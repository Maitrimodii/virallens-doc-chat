import type { VersionStatus } from './schemas.js';

export type DocumentFormat = 'pdf' | 'docx' | 'txt' | 'md';

export interface VersionInfo {
  id: string;
  versionNo: number;
  filename: string;
  format: DocumentFormat;
  sizeBytes: number;
  status: VersionStatus;
  /** Human-readable reason when status is "failed". */
  error: string | null;
  pageCount: number | null;
  /** 0-100 while processing. */
  progress: number;
  createdAt: string;
  /** True for the one version answers are drawn from. */
  isCurrent: boolean;
}

export interface DocumentSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  /** The version answers come from. Null until the first version finishes processing. */
  currentVersion: VersionInfo | null;
  /** The newest upload. Differs from currentVersion while a new version is processing or has failed. */
  latestVersion: VersionInfo;
  versionCount: number;
}

export interface DocumentDetail extends DocumentSummary {
  summary: string | null;
  suggestedQuestions: string[];
  /** Newest first. */
  versions: VersionInfo[];
}
