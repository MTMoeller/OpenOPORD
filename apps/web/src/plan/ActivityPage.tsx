import { Alert, Spinner } from '@openopord/ui';
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../api/client';
import { planActivityQuery } from '../api/queries';
import { ActivityList } from '../components/ActivityList';
import { usePlan } from './session';

export function ActivityPage() {
  const { plan } = usePlan();
  const activity = useQuery({ ...planActivityQuery(plan.id), refetchInterval: 15_000 });
  if (activity.isPending) return <Spinner label="Loading activity" />;
  if (activity.isError) return <Alert tone="danger">{errorMessage(activity.error)}</Alert>;
  return (
    <div>
      <h2 className="mb-2 text-lg font-semibold">Activity</h2>
      <p className="mb-3 text-sm text-muted">Who changed what in this plan. Entries cannot be edited or deleted.</p>
      <ActivityList items={activity.data} />
    </div>
  );
}
