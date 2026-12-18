import { Alert, Spinner } from '@openopord/ui';
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../../api/client';
import { adminActivityQuery } from '../../api/queries';
import { ActivityList } from '../../components/ActivityList';

export function ActivityTab() {
  const activity = useQuery(adminActivityQuery);
  if (activity.isPending) return <Spinner label="Loading activity" />;
  if (activity.isError) return <Alert tone="danger">{errorMessage(activity.error)}</Alert>;
  return (
    <div>
      <p className="mb-3 text-sm text-muted">
        Organization changes: sign-ins, members, roles, units and settings. Plan activity is on each plan.
      </p>
      <ActivityList items={activity.data} />
    </div>
  );
}
