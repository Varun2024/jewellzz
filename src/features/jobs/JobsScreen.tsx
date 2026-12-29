/* Jobs — work that is promised to a customer: pieces out on approval, repairs taken in, and
 * pieces made to order. Ledger and stock work is in electron/pipelines.ts. */

import { useState } from 'react';
import { ApprovalsTab } from './ApprovalsTab';
import { RepairsTab } from './RepairsTab';
import { OrdersTab } from './OrdersTab';
import { Tabs } from '@/components/ui';

type Tab = 'approvals' | 'repairs' | 'orders';

export function JobsScreen() {
  const [tab, setTab] = useState<Tab>('approvals');
  return (
    <div className="ds-v2" style={{ padding: 'var(--container-pad)', height: '100%', overflow: 'auto', boxSizing: 'border-box' }}>
      <div style={{ maxWidth: 1200, display: 'flex', flexDirection: 'column', gap: 'var(--s4)' }}>
        <Tabs<Tab>
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'approvals', label: 'Approvals' },
            { value: 'repairs',   label: 'Repairs' },
            { value: 'orders',    label: 'Orders' },
          ]}
        />
        {tab === 'approvals' && <ApprovalsTab />}
        {tab === 'repairs'   && <RepairsTab />}
        {tab === 'orders'    && <OrdersTab />}
      </div>
    </div>
  );
}
