import { ExtractableFile } from './text-extraction.port';

export type IngestInputType = {
  documentId: string;
  file: ExtractableFile;
  metadata?: Record<string, unknown>;
};
