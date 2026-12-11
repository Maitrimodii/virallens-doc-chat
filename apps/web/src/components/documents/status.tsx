import type { DocumentSummary, VersionInfo } from '@virallens/shared';
import { Badge, Spinner } from '@/components/ui';

export const isProcessing = (v: VersionInfo) =>
  v.status === 'queued' || v.status === 'parsing' || v.status === 'embedding';

const STEP: Record<string, string> = {
  queued: 'Queued',
  parsing: 'Reading',
  embedding: 'Indexing',
};

export function VersionStatusBadge({ version }: { version: VersionInfo }) {
  if (isProcessing(version)) {
    return (
      <Badge tone="blue">
        <Spinner className="size-3" />
        {STEP[version.status]}
        {version.progress > 0 && ` ${version.progress}%`}
      </Badge>
    );
  }
  if (version.status === 'failed')
    return (
      <Badge tone="red" dot>
        Failed
      </Badge>
    );
  return (
    <Badge tone="green" dot>
      Ready
    </Badge>
  );
}

/**
 * What answers come from right now. The interesting cases are a new version that is still
 * processing or that failed: the old one keeps serving, and the note says so.
 */
export function DocumentStatus({ doc }: { doc: DocumentSummary }) {
  const { currentVersion: current, latestVersion: latest } = doc;
  const newer = current && latest.id !== current.id;

  if (newer && isProcessing(latest)) {
    return (
      <StatusWithNote
        note={`Answers use v${current.versionNo} until v${latest.versionNo} is ready`}
      >
        <VersionStatusBadge version={latest} />
      </StatusWithNote>
    );
  }
  if (newer && latest.status === 'failed') {
    return (
      <StatusWithNote
        note={`v${latest.versionNo} failed. Still answering from v${current.versionNo}`}
      >
        <Badge tone="amber" dot>
          Ready · v{current.versionNo}
        </Badge>
      </StatusWithNote>
    );
  }
  return <VersionStatusBadge version={latest} />;
}

function StatusWithNote({ note, children }: { note: string; children: React.ReactNode }) {
  return (
    <span className="flex flex-col items-end gap-1">
      {children}
      <span className="text-right text-[11px] leading-tight text-muted">{note}</span>
    </span>
  );
}
