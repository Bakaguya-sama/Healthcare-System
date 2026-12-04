import { Injectable, Logger } from '@nestjs/common';
import { AiDocumentsService } from './ai-documents.service';
import { RagIngestionService } from '../../retrieval/rag-ingestion.service';

const MIME_TYPE_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
};

/** Executes only an already approved outbox request. It never makes a document active. */
@Injectable()
export class IngestApprovedKnowledgeDocumentService {
  private readonly logger = new Logger(IngestApprovedKnowledgeDocumentService.name);

  constructor(
    private readonly documents: AiDocumentsService,
    private readonly ingestion: RagIngestionService,
  ) {}

  async ingest(documentId: string): Promise<void> {
    const document = await this.documents.beginIngestion(documentId);
    if (!document) return;
    try {
      const response = await fetch(document.fileUrl);
      if (!response.ok) throw new Error('Knowledge document source is unavailable');
      const buffer = Buffer.from(await response.arrayBuffer());
      const normalizedExt = this.normalizeFileExtension(
        document.fileType,
        document.title,
      );
      const originalname = this.ensureFileNameExtension(
        document.title,
        normalizedExt,
      );
      const mimetype =
        MIME_TYPE_BY_EXTENSION[normalizedExt] ?? document.fileType;
      await this.ingestion.handleRAG({
        documentId,
        file: { buffer, originalname, mimetype },
        metadata: {
          contentHash: document.contentHash,
          documentVersion: document.documentVersion,
          language: document.knowledgeLanguage,
          scope: document.scope,
        },
      });
      await this.documents.completeIngestion(documentId);
      this.logger.log({ event: 'knowledge.ingestion.ready_for_activation', documentId });
    } catch (error) {
      await this.documents.markIngestionFailed(documentId);
      this.logger.error({ event: 'knowledge.ingestion.failed', documentId, error: error instanceof Error ? error.name : 'unknown' });
      throw error;
    }
  }

  private normalizeFileExtension(fileType?: string, title?: string): string {
    const typeLower = (fileType ?? '').trim().toLowerCase();
    if (['pdf', 'doc', 'docx', 'txt'].includes(typeLower)) return typeLower;
    if (typeLower.includes('pdf')) return 'pdf';
    if (typeLower.includes('wordprocessingml')) return 'docx';
    if (typeLower.includes('msword')) return 'doc';
    if (typeLower.includes('text/plain')) return 'txt';
    const titleExt = (title ?? '').split('.').pop()?.toLowerCase();
    if (titleExt && ['pdf', 'doc', 'docx', 'txt'].includes(titleExt)) {
      return titleExt;
    }
    return 'txt';
  }

  private ensureFileNameExtension(title: string, ext: string): string {
    const trimmed = (title || 'document').trim();
    if (new RegExp(`\\.${ext}$`, 'i').test(trimmed)) return trimmed;
    return `${trimmed}.${ext}`;
  }
}
