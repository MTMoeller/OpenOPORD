import { Tabs } from '@openopord/ui';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Page } from '../../components/AppLayout';
import { ActivityTab } from './ActivityTab';
import { InvitesTab } from './InvitesTab';
import { MembersTab } from './MembersTab';
import { OrgTab } from './OrgTab';
import { UnitsTab } from './UnitsTab';

const TABS = ['organization', 'units', 'members', 'invites', 'activity'] as const;

export function AdminPage() {
  const search = useSearch({ strict: false }) as { tab?: string };
  const navigate = useNavigate();
  const tab = TABS.includes(search.tab as (typeof TABS)[number]) ? (search.tab as string) : 'organization';
  return (
    <Page title="Organization admin" wide>
      <Tabs
        label="Admin sections"
        value={tab}
        onValueChange={(value) => navigate({ to: '/admin', search: { tab: value } })}
        items={[
          { value: 'organization', label: 'Organization', content: <OrgTab /> },
          { value: 'units', label: 'Units', content: <UnitsTab /> },
          { value: 'members', label: 'Members', content: <MembersTab /> },
          { value: 'invites', label: 'Invites', content: <InvitesTab /> },
          { value: 'activity', label: 'Activity', content: <ActivityTab /> },
        ]}
      />
    </Page>
  );
}
