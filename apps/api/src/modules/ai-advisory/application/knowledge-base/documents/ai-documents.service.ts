import type { UpsertChunksInput } from '../../retrieval/vector-store.port';
import { OutboxStatus } from '../../../../../infrastructure/outbox/entities/outbox-event.entity';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  InternalServerErrorException,
  HttpException,
  Logger,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type ClientSession, Model, Types } from 'mongoose';
import { createHash } from 'crypto';
import {
  AiDocument,
  AiDocumentDocument,
  DocumentReviewStatus,
  DocumentStatus,
} from '../../../domain/knowledge-base/documents/ai-document.entity';
import {
  AiDocumentChunk,
  AiDocumentChunkDocument,
} from '../../../domain/knowledge-base/chunks/ai-document-chunk.entity';
import {
  CreateAiDocumentDto,
  UpdateAiDocumentDto,
  QueryAiDocumentDto,
} from '../../../presentation/knowledge-base/documents/create-ai-document.dto';
import { CloudinaryService } from '../../../../../infrastructure/files/cloudinary.service';

const AI_DOCUMENT_READ_PROJECTION =
  '_id title fileUrl fileType status reviewStatus documentVersion parentDocumentId scope knowledgeLanguage source ingestionVersion validUntil uploadedBy reviewedBy reviewedAt reviewReason approvedBy approvedAt createdAt updatedAt';
import type { UploadableFile } from '../../../../../infrastructure/files/cloudinary.service';
import { RagIngestionService } from '../../retrieval/rag-ingestion.service';
import { OutboxService } from '../../../../../infrastructure/outbox/outbox.service';
import { User, type UserDocument } from '../../../../users/public-api';
import { AdminRole, UserRole } from '../../../../../core/domain/user.enums';
import {
  AuditLog,
  type AuditLogDocument,
} from '../../../../platform-audit/public-api';

@Injectable()
export class AiDocumentsService {
  private readonly logger = new Logger(AiDocumentsService.name);

  constructor(
    @InjectModel(AiDocument.name)
    private aiDocumentModel: Model<AiDocumentDocument>,
    @InjectModel(AiDocumentChunk.name)
    private aiDocumentChunkModel: Model<AiDocumentChunkDocument>,
    private readonly cloudinaryService: CloudinaryService,
    private readonly ragIngestionService: RagIngestionService,
    private readonly outbox: OutboxService,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(AuditLog.name)
    private readonly auditLogModel: Model<AuditLogDocument>,
  ) {}

  async create(
    userId: string,
    file: UploadableFile,
    createDto: CreateAiDocumentDto,
  ): Promise<AiDocument> {
    try {
      if (!file) {
        throw new BadRequestException('No file provided');
      }

      await this.assertKnowledgeManager(userId);

      const uploadResult = await this.cloudinaryService.uploadFile(
        file,
        'healthcare/ai/knowledge-base',
        'document',
      );

      const fileType = this.resolveFileType(file.originalname);
      const document = new this.aiDocumentModel({
        title: createDto.title?.trim() || file.originalname,
        fileUrl: uploadResult.secureUrl,
        fileType,
        publicId: uploadResult.publicId,
        uploadedBy: new Types.ObjectId(userId),
        contentHash: createHash('sha256').update(file.buffer).digest('hex'),
        status: DocumentStatus.PENDING_INGESTION,
        reviewStatus: DocumentReviewStatus.PENDING_REVIEW,
        validUntil: createDto.validUntil
          ? new Date(createDto.validUntil)
          : undefined,
      });

      await document.save();

      await this.recordTransition(
        document,
        userId,
        'submitted',
        undefined,
        DocumentReviewStatus.PENDING_REVIEW,
      );
      this.logger.log({
        event: 'knowledge.document.submitted',
        documentId: document._id.toString(),
      });

      return document;
    } catch (error: unknown) {
      if (
        error instanceof HttpException ||
        error instanceof BadRequestException ||
        error instanceof InternalServerErrorException
      ) {
        this.logger.error(
          `Create AI document failed: ${error.message}`,
          error.stack,
        );
        throw error;
      }

      const message = error instanceof Error ? error.message : 'Unknown error';
      this.logger.error(`Create AI document failed: ${message}`);
      throw new BadRequestException(`Failed to create AI document: ${message}`);
    }
  }

  /**
   * Creates a metadata-only PubMed reference. It deliberately contains no
   * abstract and follows the ordinary document review/ingestion/activation path.
   */
  async createExternalReference(
    userId: string,
    file: UploadableFile,
    title: string,
  ): Promise<AiDocument> {
    const document = await this.create(userId, file, { title });
    document.source = 'pubmed';
    await document.save();
    return document;
  }

  async ragIngesting(documentId: string, actorId: string): Promise<AiDocument> {
    await this.assertFullAdmin(actorId);
    const document = await this.findById(documentId);
    const previousStatus = document.status;
    const previousVersion = document.ingestionVersion;
    if (
      document.reviewStatus !== DocumentReviewStatus.APPROVED ||
      ![DocumentStatus.PENDING_INGESTION, DocumentStatus.ERROR].includes(
        previousStatus,
      )
    ) {
      throw new ConflictException(
        'Document is not eligible for ingestion retry',
      );
    }

    const nextVersion = (previousVersion ?? 1) + 1;
    const key = (version: number) =>
      `knowledge.ingestion.${String(document._id)}.${version}`;
    return this.aiDocumentModel.db.transaction(async (session) => {
      if (previousStatus === DocumentStatus.PENDING_INGESTION) {
        const status = await this.outbox.getStatus(
          key(previousVersion ?? 1),
          session,
        );
        if (
          status === OutboxStatus.PENDING ||
          status === OutboxStatus.PROCESSING
        )
          throw new ConflictException('Document ingestion is already queued');
      }
      const updated = await this.aiDocumentModel
        .findOneAndUpdate(
          {
            _id: document._id,
            reviewStatus: DocumentReviewStatus.APPROVED,
            status: previousStatus,
            ingestionVersion: previousVersion ?? null,
          },
          {
            $set: {
              status: DocumentStatus.PENDING_INGESTION,
              ingestionVersion: nextVersion,
            },
          },
          { new: true, session },
        )
        .exec();
      if (!updated)
        throw new ConflictException('Document ingestion changed concurrently');

      await this.outbox.enqueue(
        {
          eventType: 'knowledge.document.ingestion.requested.v1',
          aggregateType: 'AiDocument',
          aggregateId: updated._id,
          payload: {
            documentId: String(updated._id),
            ingestionVersion: nextVersion,
          },
          idempotencyKey: key(nextVersion),
        },
        session,
      );
      await this.recordTransition(
        updated,
        actorId,
        'rag_ingestion_retried',
        previousStatus,
        DocumentStatus.PENDING_INGESTION,
        undefined,
        session,
      );
      return updated;
    });
  }

  async approve(documentId: string, actorId: string): Promise<AiDocument> {
    await this.assertFullAdmin(actorId);
    const document = await this.findById(documentId);
    if (document.reviewStatus !== DocumentReviewStatus.PENDING_REVIEW)
      throw new BadRequestException(
        'Only a pending knowledge document can be approved',
      );
    document.reviewStatus = DocumentReviewStatus.APPROVED;
    document.status = DocumentStatus.PENDING_INGESTION;
    document.reviewedBy = new Types.ObjectId(actorId);
    document.reviewedAt = new Date();
    document.approvedBy = new Types.ObjectId(actorId);
    document.approvedAt = new Date();
    await document.save();
    await this.outbox.enqueue({
      eventType: 'knowledge.document.ingestion.requested.v1',
      aggregateType: 'AiDocument',
      aggregateId: document._id,
      payload: {
        documentId: document._id.toString(),
        ingestionVersion: document.ingestionVersion,
      },
      idempotencyKey: `knowledge.ingestion.${document._id.toString()}.${document.ingestionVersion}`,
    });
    await this.recordTransition(
      document,
      actorId,
      'approved',
      DocumentReviewStatus.PENDING_REVIEW,
      DocumentReviewStatus.APPROVED,
    );
    return document;
  }

  async replaceVersion(
    documentId: string,
    actorId: string,
    file: UploadableFile,
    dto: CreateAiDocumentDto,
  ): Promise<AiDocument> {
    await this.assertKnowledgeManager(actorId);
    const current = await this.findById(documentId);
    const replacement = await this.create(actorId, file, dto);
    replacement.parentDocumentId = current.parentDocumentId ?? current._id;
    replacement.documentVersion = current.documentVersion + 1;
    await replacement.save();
    await this.recordTransition(
      replacement,
      actorId,
      'replacement_submitted',
      undefined,
      DocumentReviewStatus.PENDING_REVIEW,
    );
    return replacement;
  }

  async reject(
    documentId: string,
    actorId: string,
    reason?: string,
  ): Promise<AiDocument> {
    await this.assertFullAdmin(actorId);
    const document = await this.findById(documentId);
    if (document.reviewStatus !== DocumentReviewStatus.PENDING_REVIEW)
      throw new BadRequestException(
        'Only a pending knowledge document can be rejected',
      );
    document.reviewStatus = DocumentReviewStatus.REJECTED;
    document.status = DocumentStatus.INACTIVE;
    document.reviewedBy = new Types.ObjectId(actorId);
    document.reviewedAt = new Date();
    document.reviewReason = reason?.trim() || null;
    await document.save();
    await this.recordTransition(
      document,
      actorId,
      'rejected',
      DocumentReviewStatus.PENDING_REVIEW,
      DocumentReviewStatus.REJECTED,
      reason,
    );
    return document;
  }

  async activate(documentId: string, actorId: string): Promise<AiDocument> {
    await this.assertFullAdmin(actorId);
    const document = await this.findById(documentId);
    if (
      document.reviewStatus !== DocumentReviewStatus.APPROVED ||
      document.status !== DocumentStatus.READY_FOR_ACTIVATION
    )
      throw new BadRequestException(
        'Only an approved and ingested knowledge document can be activated',
      );
    const parent = document.parentDocumentId ?? document._id;
    await this.aiDocumentModel.updateMany(
      {
        $or: [{ _id: parent }, { parentDocumentId: parent }],
        _id: { $ne: document._id },
      },
      { $set: { status: DocumentStatus.INACTIVE } },
    );
    document.status = DocumentStatus.ACTIVE;
    await document.save();
    await this.recordTransition(
      document,
      actorId,
      'activated',
      DocumentStatus.READY_FOR_ACTIVATION,
      DocumentStatus.ACTIVE,
    );
    return document;
  }

  async findAll(
    query: QueryAiDocumentDto,
  ): Promise<{ data: AiDocument[]; total: number }> {
    const {
      page = 1,
      limit = 10,
      status,
      search,
      sortBy = 'createdAt',
      sortOrder = -1,
    } = query;

    const filter: Record<string, unknown> = {};

    if (status) filter.status = status;
    if (search) {
      filter.$or = [{ title: { $regex: search, $options: 'i' } }];
    }

    const normalizedSortOrder: 1 | -1 = sortOrder === 1 ? 1 : -1;
    const sort = { [sortBy]: normalizedSortOrder, _id: normalizedSortOrder };

    const skip = (page - 1) * limit;
    const [data, total] = await Promise.all([
      this.aiDocumentModel
        .find(filter)
        .select(AI_DOCUMENT_READ_PROJECTION)
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean<AiDocument[]>()
        .exec(),
      this.aiDocumentModel.countDocuments(filter),
    ]);

    return { data, total };
  }

  async findById(documentId: string): Promise<AiDocument> {
    const document = await this.aiDocumentModel
      .findById(new Types.ObjectId(documentId))
      .exec();
    if (!document) {
      throw new NotFoundException(
        `AI Document with ID ${documentId} not found`,
      );
    }
    return document;
  }

  async update(
    documentId: string,
    userId: string,
    updateDto: UpdateAiDocumentDto,
  ): Promise<AiDocument> {
    await this.assertKnowledgeManager(userId);
    const allowedMetadata = {
      ...(updateDto.title !== undefined ? { title: updateDto.title } : {}),
      ...(updateDto.validUntil !== undefined
        ? {
            validUntil: updateDto.validUntil
              ? new Date(updateDto.validUntil)
              : null,
          }
        : {}),
    };
    const document = await this.aiDocumentModel.findByIdAndUpdate(
      new Types.ObjectId(documentId),
      { $set: allowedMetadata },
      { new: true, runValidators: true },
    );

    if (!document) {
      throw new NotFoundException(
        `AI Document with ID ${documentId} not found`,
      );
    }

    return document;
  }

  async indexDocument(
    documentId: string,
    totalChunks: number,
  ): Promise<AiDocument> {
    void totalChunks;
    const document = await this.aiDocumentModel.findByIdAndUpdate(
      new Types.ObjectId(documentId),
      {
        status: DocumentStatus.ACTIVE,
      },
      { new: true },
    );

    if (!document) {
      throw new NotFoundException(
        `AI Document with ID ${documentId} not found`,
      );
    }
    return document;
  }

  async incrementUsageCount(documentId: string): Promise<AiDocument> {
    const document = await this.aiDocumentModel.findByIdAndUpdate(
      new Types.ObjectId(documentId),
      {},
      { new: true },
    );

    if (!document) {
      throw new NotFoundException(
        `AI Document with ID ${documentId} not found`,
      );
    }
    return document;
  }

  async archiveDocument(
    documentId: string,
    userId: string,
  ): Promise<AiDocument> {
    await this.assertFullAdmin(userId);
    const document = await this.findById(documentId);
    const previous = document.status;
    return this.aiDocumentModel.db.transaction(async (session) => {
      const archived = await this.aiDocumentModel
        .findByIdAndUpdate(
          document._id,
          {
            $set: {
              status: DocumentStatus.INACTIVE,
              reviewStatus: DocumentReviewStatus.ARCHIVED,
            },
          },
          { new: true, session },
        )
        .exec();
      if (!archived) throw new NotFoundException('AI document not found');
      await this.aiDocumentChunkModel.updateMany(
        { documentId: archived._id },
        {
          $set: {
            isActive: false,
            reviewStatus: DocumentReviewStatus.ARCHIVED,
          },
        },
        { session },
      );
      await this.recordTransition(
        archived,
        userId,
        'archived',
        previous,
        DocumentStatus.INACTIVE,
        undefined,
        session,
      );
      return archived;
    });
  }

  async delete(documentId: string, userId: string): Promise<AiDocument> {
    await this.assertFullAdmin(userId);
    return this.deleteWithCascade(documentId);
  }

  async deleteById(documentId: string): Promise<AiDocument> {
    return this.deleteWithCascade(documentId);
  }

  async search(query: string): Promise<AiDocument[]> {
    return await this.aiDocumentModel
      .find({
        status: DocumentStatus.ACTIVE,
        $text: { $search: query },
      })
      .select(AI_DOCUMENT_READ_PROJECTION)
      .limit(10)
      .lean<AiDocument[]>()
      .exec();
  }

  /** Removes storage and integrity internals before a document crosses HTTP. */
  toPublicDocument(document: AiDocument): Record<string, unknown> {
    const value =
      typeof (document as { toObject?: unknown }).toObject === 'function'
        ? (document as unknown as { toObject: () => AiDocument }).toObject()
        : document;
    const { fileUrl, publicId, contentHash, ...safe } = value as AiDocument &
      Record<string, unknown>;
    void fileUrl;
    void publicId;
    void contentHash;
    return safe;
  }

  private extractActorId(raw: unknown): string | undefined {
    if (!raw) return undefined;
    if (typeof raw === 'string') {
      return Types.ObjectId.isValid(raw) ? raw : undefined;
    }
    if (raw instanceof Types.ObjectId) {
      return raw.toString();
    }
    if (typeof raw === 'object' && '_id' in (raw as Record<string, unknown>)) {
      return this.extractActorId((raw as Record<string, unknown>)._id);
    }
    const rawStr = String(raw);
    return Types.ObjectId.isValid(rawStr) ? rawStr : undefined;
  }

  async toPublicDocumentsWithActors(
    documents: AiDocument[],
  ): Promise<Array<Record<string, unknown>>> {
    const safeDocs = documents.map((doc) => this.toPublicDocument(doc));
    if (safeDocs.length === 0 || !this.userModel) {
      return safeDocs;
    }

    const idSet = new Set<string>();
    for (const doc of safeDocs) {
      const uploadedById = this.extractActorId(doc.uploadedBy);
      const reviewedById = this.extractActorId(doc.reviewedBy);
      const approvedById = this.extractActorId(doc.approvedBy);
      if (uploadedById) idSet.add(uploadedById);
      if (reviewedById) idSet.add(reviewedById);
      if (approvedById) idSet.add(approvedById);
    }

    if (idSet.size === 0) {
      return safeDocs;
    }

    const objectIds = Array.from(idSet).map((id) => new Types.ObjectId(id));
    const users = await this.userModel
      .find({ _id: { $in: objectIds } })
      .select('_id fullName email')
      .lean<Array<{ _id: Types.ObjectId; fullName?: string; email?: string }>>()
      .exec();

    const nameMap = new Map<string, string>();
    for (const user of users) {
      const label = user.fullName?.trim() || user.email?.trim();
      if (label) {
        nameMap.set(user._id.toString(), label);
      }
    }

    return safeDocs.map((doc) => {
      const uploadedById = this.extractActorId(doc.uploadedBy);
      const reviewedById = this.extractActorId(doc.reviewedBy);
      const approvedById = this.extractActorId(doc.approvedBy);
      return {
        ...doc,
        ...(uploadedById && nameMap.has(uploadedById)
          ? { uploadedByName: nameMap.get(uploadedById) }
          : {}),
        ...(reviewedById && nameMap.has(reviewedById)
          ? { reviewedByName: nameMap.get(reviewedById) }
          : {}),
        ...(approvedById && nameMap.has(approvedById)
          ? { approvedByName: nameMap.get(approvedById) }
          : {}),
      };
    });
  }

  async toPublicDocumentWithActors(
    document: AiDocument,
  ): Promise<Record<string, unknown>> {
    const [enriched] = await this.toPublicDocumentsWithActors([document]);
    return enriched;
  }

  private resolveFileType(fileName: string): string {
    const extension = fileName.split('.').pop()?.toLowerCase();

    if (!extension) {
      return 'txt';
    }

    if (['pdf', 'doc', 'docx', 'txt'].includes(extension)) {
      return extension;
    }

    return 'txt';
  }

  private async deleteWithCascade(documentId: string): Promise<AiDocument> {
    const existing = await this.findById(documentId);
    const documentObjectId = new Types.ObjectId(documentId);

    if (existing.publicId) {
      const cloudinaryDeleteResult = await this.cloudinaryService.deleteFile(
        existing.publicId,
        'document',
      );

      if (!cloudinaryDeleteResult.success) {
        throw new BadRequestException(
          `Failed to delete file on Cloudinary: ${cloudinaryDeleteResult.message}`,
        );
      }
    }

    await this.aiDocumentChunkModel.deleteMany({
      documentId: documentObjectId,
    });

    const deleted =
      await this.aiDocumentModel.findByIdAndDelete(documentObjectId);

    if (!deleted) {
      throw new NotFoundException(
        `AI Document with ID ${documentId} not found`,
      );
    }

    return deleted;
  }

  async completeIngestion(input: UpsertChunksInput, ingestionVersion: number) {
    return this.aiDocumentModel.db.transaction(async (session) => {
      const document = await this.aiDocumentModel
        .findOneAndUpdate(
          {
            _id: new Types.ObjectId(input.documentId),
            ingestionVersion,
            reviewStatus: DocumentReviewStatus.APPROVED,
            status: DocumentStatus.PROCESSING,
          },
          { $set: { status: DocumentStatus.READY_FOR_ACTIVATION } },
          { new: true, session },
        )
        .exec();
      if (!document) return false;

      await this.ragIngestionService.replaceChunks(input, session);
      await this.aiDocumentChunkModel.updateMany(
        { documentId: document._id },
        {
          $set: {
            reviewStatus: DocumentReviewStatus.APPROVED,
            validUntil: document.validUntil,
            isActive: true,
          },
        },
        { session },
      );
      return true;
    });
  }

  async beginIngestion(
    documentId: string,
    ingestionVersion: number,
  ): Promise<AiDocument | null> {
    // BullMQ owns the delivery lock. PROCESSING lets it resume the same version
    // after a stalled job. Publication still requires a conditional DB write.
    return this.aiDocumentModel
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(documentId),
          ingestionVersion,
          reviewStatus: DocumentReviewStatus.APPROVED,
          status: {
            $in: [DocumentStatus.PENDING_INGESTION, DocumentStatus.PROCESSING],
          },
        },
        { $set: { status: DocumentStatus.PROCESSING } },
        { new: true },
      )
      .exec();
  }

  async markIngestionFailed(
    documentId: string,
    ingestionVersion: number,
  ): Promise<void> {
    await this.aiDocumentModel
      .updateOne(
        {
          _id: new Types.ObjectId(documentId),
          ingestionVersion,
          reviewStatus: DocumentReviewStatus.APPROVED,
          status: DocumentStatus.PROCESSING,
        },
        { $set: { status: DocumentStatus.ERROR } },
      )
      .exec();
  }

  private async assertKnowledgeManager(userId: string): Promise<void> {
    const user = await this.userModel
      .findById(userId)
      .select('role adminProfile.adminRole')
      .lean()
      .exec();
    if (
      user?.role !== UserRole.ADMIN ||
      ![AdminRole.AI_MANAGER, AdminRole.SUPER_ADMIN].includes(
        user.adminProfile?.adminRole as AdminRole,
      )
    )
      throw new ForbiddenException(
        'Only an AI manager may submit or update knowledge documents',
      );
  }

  private async assertFullAdmin(userId: string): Promise<void> {
    const user = await this.userModel
      .findById(userId)
      .select('role adminProfile.adminRole')
      .lean()
      .exec();
    if (
      user?.role !== UserRole.ADMIN ||
      user.adminProfile?.adminRole !== AdminRole.SUPER_ADMIN
    )
      throw new ForbiddenException(
        'Only a full administrator may review or activate knowledge documents',
      );
  }

  private async recordTransition(
    document: AiDocument,
    actorId: string,
    action: string,
    fromStatus?: string,
    toStatus?: string,
    reason?: string,
    session?: ClientSession,
  ): Promise<void> {
    const audit = {
      domain: 'knowledge_base',
      entityType: 'AiDocument',
      entityId: document._id,
      action,
      actorId: new Types.ObjectId(actorId),
      fromStatus,
      toStatus,
      reason: reason?.slice(0, 500),
      metadata: {
        documentVersion: document.documentVersion,
        ingestionVersion: document.ingestionVersion,
      },
    };
    if (session) await this.auditLogModel.create([audit], { session });
    else await this.auditLogModel.create(audit);
  }
}
