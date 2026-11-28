import { Hammer } from 'lucide-react';
import { PageHeader, Panel, EmptyState } from '../components/ui';

/** Honest placeholder for a view that has not landed yet. Its API may already exist; the UI does not. */
export function ComingNext({ title, detail }: { title: string; detail: string }) {
  return (
    <div>
      <PageHeader title={title} />
      <Panel>
        <EmptyState icon={<Hammer className="size-6" />} title="Coming next" detail={detail} />
      </Panel>
    </div>
  );
}
