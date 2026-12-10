import type { DocumentSummary, VersionInfo } from '@virallens/shared';
import { Badge, Spinner } from '@/components/ui';

export const isProcessing = (v: VersionInfo) =>
  v.status === 'queued' || v.status === 'parsing' || v.status === 'embedding';

const STEP: Record<string, string> = {
  queued: 'Waiting',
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
  if (version.status === 'failed') return <Badge tone="red">Failed</Badge>;
  return <Badge tone="green">Ready</Badge>;
}

/**
 * One line that tells the user what answers come from right now. The interesting cases
 * are a new version that is still processing or that failed: the old one keeps serving.
 */
export function DocumentStatus({ doc }: { doc: DocumentSummary }) {
  const { currentVersion: current, latestVersion: latest } = doc;
  const newer = current && latest.id !== current.id;

  if (newer && isProcessing(latest)) {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <Badge tone="green">v{current.versionNo} ready</Badge>
        <span className="text-xs text-zinc-500">
          v{latest.versionNo} processing — answers use v{current.versionNo} until it&apos;s done
        </span>
        <VersionStatusBadge version={latest} />
      </span>
    );
  }
  if (newer && latest.status === 'failed') {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <Badge tone="green">v{current.versionNo} ready</Badge>
        <Badge tone="red">v{latest.versionNo} failed</Badge>
        <span className="text-xs text-zinc-500">Still answering from v{current.versionNo}.</span>
      </span>
    );
  }
  return <VersionStatusBadge version={latest} />;
}
