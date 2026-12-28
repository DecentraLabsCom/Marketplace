/**
 * CreditAccountPanel — shows an institutional user's service-credit balance,
 * upcoming lot expiries, recent credit movements, and pending funding-order status.
 *
 * Only rendered for SSO (institutional) users that have a billing backend URL.
 */
import React, { useMemo, useState } from 'react';
import {
  useCreditAccountSummary,
  useCreditLots,
  useFundingOrders,
  useCreditMovements,
  useInstitutionalSpendingStats,
} from '@/hooks/billing/useBillingAccount';
import { formatRawCredits, trimTrailingZeros } from '@/utils/blockchain/creditUnits';

const LOW_AVAILABLE_CREDIT_THRESHOLD = 50;
const CREDIT_PANEL_TEXT_COLOR = 'var(--color-ui-label-light)';

const STATUS_LABELS = {
  DRAFT: 'Awaiting invoice',
  INVOICED: 'Invoice issued — payment pending',
  PAID: 'Payment received',
  CREDITED: 'Credits issued',
  CANCELLED: 'Cancelled',
};

const FUNDING_ORDER_STATUS_COLOR = {
  DRAFT: 'text-yellow-400',
  INVOICED: 'text-blue-400',
  PAID: 'text-green-400',
  CREDITED: 'text-emerald-400',
  CANCELLED: 'text-slate-500',
};

const MOVEMENT_LABELS = {
  MINT: 'Credited',
  LOCK: 'Locked',
  CAPTURE: 'Captured',
  CANCEL: 'Credits returned',
  ADJUST: 'Adjusted',
  EXPIRE: 'Expired',
};

const MOVEMENT_COLORS = {
  MINT: 'text-emerald-400',
  LOCK: 'text-yellow-400',
  CAPTURE: 'text-blue-400',
  CANCEL: 'text-orange-400',
  ADJUST: 'text-purple-400',
  EXPIRE: 'text-red-400',
};

const formatCredits = (value) => {
  if (value === null || value === undefined) return '0';
  const parsed = Number.parseFloat(value)
  if (!Number.isFinite(parsed)) return '0'
  return trimTrailingZeros(parsed.toFixed(5))
};

const formatEur = (value) => {
  if (value === null || value === undefined) return '—';
  return `€${parseFloat(value).toLocaleString('en-IE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const formatDate = (isoString) => {
  if (!isoString) return '—';
  try {
    return new Date(isoString).toLocaleDateString('en-IE', { dateStyle: 'medium' });
  } catch {
    return isoString;
  }
};

const formatDateTime = (isoString) => {
  if (!isoString) return '—';
  try {
    return new Date(isoString).toLocaleString('en-IE', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return isoString;
  }
};

const formatPeriodDate = (timestamp) => {
  if (timestamp === null || timestamp === undefined) return '—';
  const numericTimestamp = Number(timestamp);
  if (!Number.isFinite(numericTimestamp) || numericTimestamp <= 0) return '—';

  try {
    return new Date(numericTimestamp * 1000).toLocaleDateString('en-IE', { dateStyle: 'medium' });
  } catch {
    return '—';
  }
};

const hasLowAvailableCredits = (value) => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed < LOW_AVAILABLE_CREDIT_THRESHOLD;
};

export default function CreditAccountPanel({ showProviderDetails = true }) {
  const accountQuery = useCreditAccountSummary();
  const loadDetails = showProviderDetails && Boolean(accountQuery.data) && !accountQuery.isError
  const lotsQuery = useCreditLots({ enabled: loadDetails });
  const fundingOrdersQuery = useFundingOrders({ enabled: loadDetails });
  const movementsQuery = useCreditMovements({ limit: 10, enabled: loadDetails });
  const spendingStatsQuery = useInstitutionalSpendingStats();
  const { data: account, isLoading: accountLoading, isError: accountErrorState, error: accountError } = accountQuery;
  const { data: lots } = lotsQuery;
  const { data: fundingOrders } = fundingOrdersQuery;
  const { data: movements } = movementsQuery;
  const { data: spendingStats } = spendingStatsQuery;
  const [showAllMovements, setShowAllMovements] = useState(false);

  const detailQueries = [lotsQuery, fundingOrdersQuery, movementsQuery];
  const hasDetailError = loadDetails && detailQueries.some((query) => query.isError);
  const isMissingAccount = accountError?.status === 404 || accountError?.code === 'CREDIT_ACCOUNT_NOT_FOUND';

  const retryAccount = () => accountQuery.refetch?.()
  const retryDetails = () => {
    if (loadDetails) detailQueries.filter(query => query.isError).forEach(query => query.refetch?.())
  }

  const expiringLots = useMemo(() => {
    if (!Array.isArray(lots)) return [];
    const now = new Date();
    const soon = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000); // 30 days
    return lots
      .filter((lot) => lot.expiresAt && !lot.expired && new Date(lot.expiresAt) <= soon)
      .sort((a, b) => new Date(a.expiresAt) - new Date(b.expiresAt))
      .slice(0, 3);
  }, [lots]);

  const activeFundingOrders = useMemo(() => {
    if (!Array.isArray(fundingOrders)) return [];
    return fundingOrders
      .filter((o) => o.status !== 'CANCELLED' && o.status !== 'CREDITED')
      .slice(0, 5);
  }, [fundingOrders]);

  const recentMovements = useMemo(() => {
    if (!Array.isArray(movements)) return [];
    return showAllMovements ? movements : movements.slice(0, 5);
  }, [movements, showAllMovements]);

  const shouldShowTopUpNotice = activeFundingOrders.length === 0 && hasLowAvailableCredits(account?.available);

  if (accountLoading) {
    return (
      <div
        data-testid="credit-account-panel-loading"
        className="rounded-xl p-5 animate-pulse"
        style={{ backgroundColor: 'var(--color-background-surface)', border: '1px solid var(--color-ui-label-medium)' }}
      >
        <div className="h-4 bg-slate-700 rounded w-40 mb-3" />
        <div className="h-3 bg-slate-700 rounded w-64" />
      </div>
    );
  }

  if (accountErrorState && !account) {
    return (
      <div
        data-testid="credit-account-panel-status"
        className="rounded-xl p-5 space-y-3"
        style={{ backgroundColor: 'var(--color-background-surface)', border: '1px solid var(--color-ui-label-medium)' }}
      >
        <div role="alert" className="text-sm text-amber-200">
          <p className="font-semibold">{isMissingAccount ? 'No credit account exists' : 'Credit account could not be loaded'}</p>
          <p className="mt-1 opacity-80">
            {isMissingAccount
              ? 'Your institution does not have a service-credit account yet.'
              : 'The credit service is temporarily unavailable.'}
          </p>
          {accountError?.correlationId && <small>Support reference {accountError.correlationId}</small>}
        </div>
        <button
          type="button"
          onClick={retryAccount}
          className="text-xs px-3 py-1.5 rounded border border-slate-500 hover:border-slate-300"
          style={{ color: 'var(--color-slate-500)' }}
        >
          Retry
        </button>
      </div>
    );
  }

  if (!account) {
    return (
      <div role="alert" data-testid="credit-account-panel-status" className="rounded-xl p-5 text-sm text-amber-200">
        Credit account could not be loaded
      </div>
    );
  }

  return (
    <div
      data-testid="credit-account-panel"
      className="rounded-xl p-5 space-y-4"
      style={{ backgroundColor: 'var(--color-background-surface)', border: '1px solid var(--color-ui-label-medium)' }}
    >
      {accountErrorState && (
        <div role="alert" className="rounded border border-amber-400/40 bg-amber-400/10 p-3 text-xs text-amber-200">
          <p>Credit account could not be loaded. Showing the last successful data.</p>
          <button type="button" onClick={retryAccount} className="mt-2 underline">Retry</button>
        </div>
      )}

      {hasDetailError && !accountErrorState && (
        <div role="alert" className="rounded border border-amber-400/40 bg-amber-400/10 p-3 text-xs text-amber-200">
          <p>Credit account details could not be loaded. Some sections may be incomplete.</p>
          <button type="button" onClick={retryDetails} className="mt-2 underline">Retry</button>
        </div>
      )}

      {/* Balance grid */}
      <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm" style={{ color: CREDIT_PANEL_TEXT_COLOR }}>
        <span>Available</span>
        <span className="text-right text-base font-semibold">{formatCredits(account.available)} credits</span>
        <span>Locked</span>
        <span className="text-right text-base font-semibold">{formatCredits(account.locked)} credits</span>
        <span>Consumed</span>
        <span className="text-right text-base font-semibold">{formatCredits(account.consumed)} credits</span>
        {account.adjusted > 0 && (
          <>
            <span>Adjusted</span>
            <span className="text-right text-base font-semibold">{formatCredits(account.adjusted)} credits</span>
          </>
        )}
        {account.expired > 0 && (
          <>
            <span>Expired</span>
            <span className="text-right text-base font-semibold">{formatCredits(account.expired)} credits</span>
          </>
        )}
      </div>

      {spendingStats && (
        <div
          data-testid="institutional-spending-stats"
          className="rounded-lg border border-slate-600/70 bg-slate-900/30 p-3 space-y-2"
        >
          <p className="text-sm font-medium" style={{ color: 'var(--color-text-inverse)' }}>
            User spending limit
          </p>
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm" style={{ color: CREDIT_PANEL_TEXT_COLOR }}>
            <span>Remaining this period</span>
            <span className="text-right font-semibold">
              {formatRawCredits(spendingStats.remainingAllowance)} credits
            </span>
            <span>Used this period</span>
            <span className="text-right font-semibold">
              {formatRawCredits(spendingStats.currentPeriodSpent)} credits
            </span>
          </div>
          <div
            data-testid="institutional-spending-period-limit"
            className="flex items-center justify-between gap-4 whitespace-nowrap text-sm"
            style={{ color: CREDIT_PANEL_TEXT_COLOR }}
          >
            <span>Resets on</span>
            <span className="text-right font-semibold">
              {formatPeriodDate(spendingStats.periodEnd)}
            </span>
          </div>
        </div>
      )}

      {spendingStatsQuery.isError && !accountErrorState && (
        <div role="alert" className="rounded border border-amber-400/40 bg-amber-400/10 p-3 text-xs text-amber-200">
          <p>User spending limit could not be loaded. The account balance is still available.</p>
          <button type="button" onClick={() => spendingStatsQuery.refetch?.()} className="mt-2 underline">
            Retry
          </button>
        </div>
      )}

      {/* Expiring lots */}
      {showProviderDetails && expiringLots.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-medium" style={{ color: 'var(--color-text-inverse)' }}>
            ⚠️ Expiring credit lots (next 30 days)
          </p>
          <ul className="space-y-1">
            {expiringLots.map((lot) => (
              <li key={lot.id} className="flex justify-between text-sm" style={{ color: CREDIT_PANEL_TEXT_COLOR }}>
                <span>{formatCredits(lot.remaining ?? lot.amount)} credits</span>
                <span>expires {formatDate(lot.expiresAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Active funding orders */}
      {showProviderDetails && activeFundingOrders.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-medium" style={{ color: 'var(--color-text-inverse)' }}>
            📄 Pending top-up orders
          </p>
          <ul className="space-y-1">
            {activeFundingOrders.map((order) => (
              <li key={order.id} className="flex justify-between text-sm">
                <span style={{ color: CREDIT_PANEL_TEXT_COLOR }}>
                  {formatEur(order.eurGrossAmount)}
                  {order.reference ? ` · ${order.reference}` : ''}
                </span>
                <span className={FUNDING_ORDER_STATUS_COLOR[order.status] || 'text-slate-400'}>
                  {STATUS_LABELS[order.status] || order.status}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Recent activity */}
      {showProviderDetails && recentMovements.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-medium" style={{ color: 'var(--color-text-inverse)' }}>
            📋 Recent activity
          </p>
          <ul data-testid="credit-movements-list" className="space-y-1">
            {recentMovements.map((mov) => (
              <li key={mov.id} className="flex justify-between text-sm" style={{ color: CREDIT_PANEL_TEXT_COLOR }}>
                <span className="flex items-center gap-1.5">
                  <span className={MOVEMENT_COLORS[mov.movementType] || 'text-slate-400'}>
                    {MOVEMENT_LABELS[mov.movementType] || mov.movementType}
                  </span>
                  {mov.reference && (
                    <span className="truncate max-w-30">{mov.reference}</span>
                  )}
                </span>
                <span className="flex items-center gap-2">
                  <span className="font-medium">{formatCredits(mov.amount)}</span>
                  <span>{formatDateTime(mov.createdAt)}</span>
                </span>
              </li>
            ))}
          </ul>
          {Array.isArray(movements) && movements.length > 5 && !showAllMovements && (
            <button
              onClick={() => setShowAllMovements(true)}
              className="text-xs mt-1 hover:underline"
              style={{ color: CREDIT_PANEL_TEXT_COLOR }}
            >
              Show all {movements.length} movements
            </button>
          )}
        </div>
      )}

      {/* No orders message */}
      {showProviderDetails && shouldShowTopUpNotice && (
        <p className="text-xs" style={{ color: CREDIT_PANEL_TEXT_COLOR }}>
          No pending top-up orders. Contact your administrator to request service-credit top-up.
        </p>
      )}
    </div>
  );
}
