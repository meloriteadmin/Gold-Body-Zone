import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity, AlertCircle, ArrowRight, ArrowUpRight, CalendarDays,
  ChevronRight, ClipboardList, Gavel, HardDrive, Images, IndianRupee,
  Plus, RefreshCw, Trophy, Users,
} from 'lucide-react';
import { AdminButton, AdminSkeletonCard, humanizeError } from '../components/admin/AdminUi.jsx';
import { StatusBadge } from '../components/common/StatusBadge.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { apiClient } from '../lib/apiClient.js';
import { formatDate, formatDateTime } from '../utils/formatters.js';

const number = new Intl.NumberFormat('en-IN');
const currency = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2,
});

const eventFilters = [
  { value: 'all', label: 'All events' },
  { value: 'current', label: 'Current' },
  { value: 'completed', label: 'Completed' },
];

const eventStatuses = {
  COMPLETED: ['completed', 'Completed'],
  LIVE: ['accent', 'Live today'],
  DRAFT: ['draft', 'Draft'],
  UNPUBLISHED: ['draft', 'Unpublished'],
  OPEN: ['published', 'Open for entries'],
  CLOSING_SOON: ['pending', 'Closing soon'],
  CLOSED: ['draft', 'Entries closed'],
};

function Panel({ title, icon: Icon, action, children }) {
  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-white/10 bg-[#191919]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
        <h3 className="flex items-center gap-2.5 text-sm font-bold text-white">
          <Icon className="size-4 text-[#fb784b]" aria-hidden="true" />
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function SectionLink({ to, children }) {
  return (
    <Link to={to} className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-300 hover:text-[#fb784b]">
      {children} <ArrowUpRight className="size-3.5" aria-hidden="true" />
    </Link>
  );
}

function Metric({ label, value, detail, icon: Icon, accent }) {
  return (
    <div className="min-w-0 rounded-2xl border border-white/10 bg-[#191919] p-4 sm:p-5">
      <div className="flex items-center gap-2 text-xs font-semibold text-zinc-300 sm:text-sm">
        <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${accent}`}>
          <Icon className="size-4" aria-hidden="true" />
        </span>
        {label}
      </div>
      <p className="mt-3 break-words text-2xl font-extrabold tracking-tight text-white tabular-nums sm:text-3xl">{value}</p>
      <p className="mt-1 text-xs leading-relaxed text-zinc-400">{detail}</p>
    </div>
  );
}

function CompetitionOverview({ competitions }) {
  const [filter, setFilter] = useState('all');
  const [expanded, setExpanded] = useState(false);
  const filtered = competitions.filter((event) => filter === 'all' || event.isCompleted === (filter === 'completed'));
  const visible = expanded ? filtered : filtered.slice(0, 6);

  return (
    <Panel title="Competition overview" icon={CalendarDays} action={<SectionLink to="/admin/competitions">Manage competitions</SectionLink>}>
      <div className="flex flex-wrap gap-1.5 px-5 pt-4 pb-2" aria-label="Filter competitions">
        {eventFilters.map(({ value, label }) => (
          <button
            type="button" key={value} aria-pressed={filter === value}
            onClick={() => { setFilter(value); setExpanded(false); }}
            className={`min-h-[44px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/70 ${filter === value ? 'bg-white/10 text-white' : 'text-zinc-400 hover:text-white'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {visible.length ? (
        <ul className="divide-y divide-white/[0.07] px-5">
          {visible.map((event) => {
            const [variant, label] = eventStatuses[event.status === 'PUBLISHED' ? event.registrationStatus : event.status];
            const count = event.confirmedRegistrations;
            const capacity = event.maxParticipants;
            return (
              <li key={event.id}>
                <Link
                  to={`/admin/competitions/${event.id}`}
                  className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-lg py-3.5 focus-visible:outline-2 focus-visible:outline-[#fb784b] sm:grid-cols-[minmax(0,1fr)_9.5rem_6rem_1rem]"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white group-hover:text-[#fb784b]">{event.name}</p>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                      {event.eventDate ? formatDate(event.eventDate) : 'Date to be set'}{event.venue && ` · ${event.venue}`}
                    </p>
                  </div>
                  <div className="col-start-1 row-start-2 sm:col-auto sm:row-auto">
                    <StatusBadge variant={variant}>{label}</StatusBadge>
                  </div>
                  <div className="col-start-2 row-span-2 row-start-1 min-w-16 text-right sm:col-auto sm:row-span-1 sm:row-auto">
                    <p className="text-sm font-bold text-white tabular-nums">
                      {number.format(count)}{capacity && <span className="font-normal text-zinc-400"> / {number.format(capacity)}</span>}
                    </p>
                    <p className="mt-1 text-xs text-zinc-400">Confirmed</p>
                    {capacity && (
                      <progress className="mt-2 block h-1 w-full overflow-hidden rounded-full bg-white/10 [&::-webkit-progress-bar]:bg-white/10 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-[#f15a24] [&::-moz-progress-bar]:bg-[#f15a24]"
                        value={Math.min(count, capacity)} max={capacity} aria-label={`${event.name} capacity`} />
                    )}
                  </div>
                  <ChevronRight className="hidden size-4 text-zinc-500 group-hover:text-[#fb784b] sm:block" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>
      ) : <p className="px-5 py-8 text-sm text-zinc-400">No competitions in this view.</p>}
      {filtered.length > 6 && (
        <button type="button" onClick={() => setExpanded(!expanded)} className="mx-5 my-2 min-h-[44px] text-xs font-semibold text-[#fb784b] hover:underline">
          {expanded ? 'Show fewer competitions' : `Show all ${number.format(filtered.length)} competitions`}
        </button>
      )}
    </Panel>
  );
}

function RecentRegistrations({ registrations }) {
  return (
    <Panel title="Recent registrations" icon={ClipboardList}>
      {registrations.length ? (
        <ul className="divide-y divide-white/[0.07] px-5">
          {registrations.map(({ id, participantName, registrationCode, createdAt, competition }) => (
            <li key={id}>
              <Link to={`/admin/competitions/${competition.id}?tab=registrations`} className="group flex items-start justify-between gap-3 rounded-lg py-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white group-hover:text-[#fb784b]">{participantName}</p>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-400">{competition.name} · {registrationCode}</p>
                </div>
                <time dateTime={createdAt} className="shrink-0 pt-0.5 text-xs text-zinc-400">{formatDate(createdAt)}</time>
              </Link>
            </li>
          ))}
        </ul>
      ) : <p className="px-5 py-8 text-sm text-zinc-400">No confirmed registrations yet.</p>}
    </Panel>
  );
}

function StorageOverview({ storage, error }) {
  const items = [
    { label: 'Image uploads', icon: Images, usage: storage?.images, limit: 'quota' },
    { label: 'Database', icon: HardDrive, usage: storage?.database, limit: 'monitoring threshold' },
  ];
  const mb = (bytes) => `${number.format(Math.round(bytes / 104857.6) / 10)} MB`;

  return (
    <Panel title="Storage usage" icon={HardDrive}>
      <div className="space-y-5 px-5 py-4">
        {error && <p role="alert" className="text-xs text-amber-300">Storage refresh failed. {error}</p>}
        {items.map(({ label, icon: Icon, usage, limit }) => {
          const warning = usage?.percent >= 70;
          return (
            <div key={label}>
              <div className="flex items-center justify-between gap-3 text-xs">
                <p className="flex items-center gap-2 font-semibold text-zinc-200"><Icon className="size-3.5 text-zinc-400" aria-hidden="true" />{label}</p>
                {usage && <span className={`tabular-nums ${warning ? 'text-amber-300' : 'text-zinc-300'}`}>{usage.percent}% used</span>}
              </div>
              {usage ? (
                <>
                  <progress className={`mt-2 block h-1.5 w-full overflow-hidden rounded-full bg-white/10 [&::-webkit-progress-bar]:bg-white/10 [&::-webkit-progress-value]:rounded-full ${warning ? '[&::-webkit-progress-value]:bg-amber-400 [&::-moz-progress-bar]:bg-amber-400' : '[&::-webkit-progress-value]:bg-[#f15a24] [&::-moz-progress-bar]:bg-[#f15a24]'}`}
                    value={Math.min(100, usage.percent)} max={100} aria-label={`${label} used`} />
                  <p className="mt-2 text-xs leading-relaxed text-zinc-400">{mb(usage.usedBytes)} used · {mb(usage.quotaBytes)} {limit}</p>
                  {warning && <p className="mt-1 text-xs text-amber-300">{usage.warningLevel || 70}% warning threshold reached</p>}
                </>
              ) : <p className="mt-2 text-xs text-zinc-400">{error ? 'Measurement unavailable' : 'Waiting for measurement'}</p>}
            </div>
          );
        })}
        {storage?.measuredAt && <p className="border-t border-white/10 pt-3 text-xs text-zinc-400">Measured {formatDateTime(storage.measuredAt)}</p>}
      </div>
    </Panel>
  );
}

export function DashboardOverviewPage() {
  const { accessToken, adminProfile } = useAuth();
  const [dashboard, setDashboard] = useState(null);
  const [storage, setStorage] = useState(null);
  const [storageError, setStorageError] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setDashboard(await apiClient.fetchAdminDashboard(accessToken));
    } catch (err) {
      setError(humanizeError(err.message, 'Dashboard data is unavailable.'));
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  const loadStorage = useCallback(async () => {
    try {
      setStorage(await apiClient.fetchAdminStorage());
      setStorageError('');
    } catch (err) {
      setStorageError(err.message || 'Try refreshing the dashboard.');
    }
  }, []);

  useEffect(() => {
    loadDashboard();
    window.addEventListener('admin-data-changed', loadDashboard);
    return () => window.removeEventListener('admin-data-changed', loadDashboard);
  }, [loadDashboard]);

  useEffect(() => {
    loadStorage();
    const timer = window.setInterval(loadStorage, 60_000);
    return () => window.clearInterval(timer);
  }, [loadStorage]);

  const stats = dashboard?.stats;
  const name = adminProfile?.fullName?.trim();
  const today = new Intl.DateTimeFormat('en-IN', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(new Date());

  return (
    <div className="mx-auto max-w-[90rem] space-y-5">
      <section className="flex flex-wrap items-end justify-between gap-5 border-b border-white/10 pb-5">
        <div>
          <p className="flex items-center gap-2 text-xs font-semibold text-zinc-400"><CalendarDays className="size-4 text-[#fb784b]" aria-hidden="true" />{today}</p>
          <h2 className="mt-2 text-4xl leading-none font-bold tracking-wide text-white sm:text-5xl">Event overview</h2>
          {name && <p className="mt-2 text-sm text-zinc-400">Welcome back, {name}.</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AdminButton variant="secondary" disabled={loading} onClick={() => { loadDashboard(); loadStorage(); }}>
            <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh
          </AdminButton>
          <Link to="/admin/competitions?add=1" className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-r from-[#F15A24] to-[#E94B16] px-4 py-2 text-xs font-bold text-white shadow-lg shadow-[#F15A24]/20 hover:brightness-110">
            <Plus className="size-4" aria-hidden="true" /> Add competition
          </Link>
        </div>
      </section>

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/35 bg-red-500/10 p-4 text-sm text-red-200">
          <p className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0 text-red-400" aria-hidden="true" />
            <span>{error}</span>
          </p>
          <AdminButton variant="secondary" onClick={() => { loadDashboard(); loadStorage(); }}>
            <RefreshCw className="size-3.5" aria-hidden="true" /> Retry
          </AdminButton>
        </div>
      )}
      {loading && !dashboard && (
        <div aria-busy="true" aria-label="Loading dashboard" className="space-y-5">
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {[1, 2, 3, 4].map((n) => <AdminSkeletonCard key={n} rows={1} />)}
          </div>
          <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]">
            <AdminSkeletonCard rows={4} />
            <AdminSkeletonCard rows={3} />
          </div>
        </div>
      )}

      {stats && (
        <>
          <section aria-label="Key metrics" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Metric label="Competitions" icon={Trophy} value={number.format(stats.totalCompetitions)}
              detail={`${number.format(stats.publishedCompetitions)} published · ${number.format(stats.draftCompetitions)} drafts · ${number.format(stats.completedCompetitions)} completed`}
              accent="bg-orange-400/10 text-[#fb784b]" />
            <Metric label="Confirmed entries" icon={Users} value={number.format(stats.confirmedRegistrations)}
              detail={`${number.format(stats.acceptingRegistrations)} events accepting entries`}
              accent="bg-sky-400/10 text-sky-300" />
            <Metric label="Net collections" icon={IndianRupee} value={currency.format(stats.netCollections)} detail="Verified payments after refunds"
              accent="bg-emerald-400/10 text-emerald-300" />
            <Metric label="Unresolved checkouts" icon={Activity} value={number.format(stats.pendingCheckouts)} detail="Awaiting settlement or closure"
              accent="bg-amber-400/10 text-amber-300" />
          </section>

          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]">
            <div className="grid min-w-0 gap-5">
              <CompetitionOverview competitions={dashboard.competitions} />
              <RecentRegistrations registrations={dashboard.recentRegistrations} />
            </div>
            <div className="grid min-w-0 gap-5">
              <Panel title="Judging operations" icon={Gavel}>
                <dl className="grid grid-cols-2 divide-x divide-white/10 px-5 py-5">
                  <div className="pr-3"><dt className="text-xs text-zinc-400">Assigned judges</dt><dd className="mt-2 text-2xl font-bold text-white tabular-nums">{number.format(stats.activeJudges)}</dd></div>
                  <div className="pl-4"><dt className="text-xs text-zinc-400">Open heats</dt><dd className="mt-2 text-2xl font-bold text-white tabular-nums">{number.format(stats.openHeats)}</dd></div>
                </dl>
                <Link to="/admin/judge" className="flex items-center justify-between gap-2 border-t border-white/10 px-5 py-3.5 text-xs font-semibold text-zinc-200 hover:text-[#fb784b]">
                  Judging control room <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              </Panel>
              <StorageOverview storage={storage} error={storageError} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
