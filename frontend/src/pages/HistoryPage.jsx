import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  History,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  AdminButton,
  AdminConfirmDialog,
  AdminSkeletonCard,
  AdminToast,
  humanizeError,
} from '../components/admin/AdminUi.jsx';
import { CompetitionCard } from '../components/admin/CompetitionCard.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { apiClient } from '../lib/apiClient.js';

export function HistoryPage() {
  const { accessToken } = useAuth();

  const [competitions, setCompetitions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [uploadingId, setUploadingId] = useState('');
  const [success, setSuccess] = useState('');
  const [restoreTarget, setRestoreTarget] = useState(null);
  const [restoring, setRestoring] = useState(false);
  useEffect(() => {
    if (!success) return undefined;
    const timer = window.setTimeout(() => setSuccess(''), 3500);
    return () => window.clearTimeout(timer);
  }, [success]);

  const loadHistory = useCallback(async ({ silent = false } = {}) => {
    if (!accessToken) return;
    if (!silent) { setLoading(true); setError(''); }
    try {
      const res = await apiClient.fetchAdminCompetitions(accessToken, {
        history: true,
      });
      setCompetitions(res.competitions || []);
    } catch (err) {
      if (!silent) setError(humanizeError(err.message, 'Failed to load completed competitions.'));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    const refresh = () => loadHistory({ silent: true });
    window.addEventListener('admin-data-changed', refresh);
    return () => window.removeEventListener('admin-data-changed', refresh);
  }, [loadHistory]);

  const filteredCompetitions = useMemo(() => {
    return competitions.filter((comp) => {
      // Event Type filter
      if (typeFilter !== 'ALL' && comp.competitionType !== typeFilter) {
        return false;
      }

      // Custom Date Range filter
      if (startDate || endDate) {
        const compDateRaw = comp.eventDate || comp.completedAt;
        if (!compDateRaw) return false;

        const target = new Date(compDateRaw);
        if (Number.isNaN(target.getTime())) return false;

        const localY = target.getFullYear();
        const localM = String(target.getMonth() + 1).padStart(2, '0');
        const localD = String(target.getDate()).padStart(2, '0');
        const localYMD = `${localY}-${localM}-${localD}`;
        const utcYMD = target.toISOString().slice(0, 10);

        if (startDate) {
          const matchesStart = localYMD >= startDate || utcYMD >= startDate;
          if (!matchesStart) return false;
        }

        if (endDate) {
          const matchesEnd = localYMD <= endDate || utcYMD <= endDate;
          if (!matchesEnd) return false;
        }
      }

      // Text search
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const nameMatch = comp.name?.toLowerCase().includes(query);
        const venueMatch = comp.venue?.toLowerCase().includes(query);
        return nameMatch || venueMatch;
      }
      return true;
    });
  }, [competitions, typeFilter, startDate, endDate, searchQuery]);

  const resetFilters = () => {
    setSearchQuery('');
    setTypeFilter('ALL');
    setStartDate('');
    setEndDate('');
  };
  const restoreCompetition = async (competition) => {
    setRestoreTarget(competition);
  };
  const confirmRestoreCompetition = async () => {
    if (!restoreTarget) return;
    setRestoring(true);
    try {
      await apiClient.toggleCompetitionCompletion(accessToken, restoreTarget.id, false);
      setSuccess(`Restored "${restoreTarget.name}" to active competitions.`);
      setRestoreTarget(null);
      await loadHistory();
    } catch (err) {
      setError(humanizeError(err.message, 'Could not restore competition.'));
    } finally {
      setRestoring(false);
    }
  };
  const uploadHistoryPhotos = async (competition, files) => {
    const images = Array.from(files || []);
    if (!images.length) return;
    if (images.some((file) => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024)) {
      setError('Use JPEG, PNG or WebP images under 5 MB each.');
      return;
    }
    setUploadingId(competition.id);
    setError('');
    try {
      for (let offset = 0; offset < images.length; offset += 20) {
        await apiClient.uploadCompetitionPhotos(accessToken, competition.id, images.slice(offset, offset + 20), '');
      }
      setSuccess(`${images.length} photo(s) added to ${competition.name}.`);
      await loadHistory();
    } catch (err) {
      setError(humanizeError(err.message, 'Could not upload photos.'));
    } finally {
      setUploadingId('');
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-white/[0.08] bg-[#222222] p-5 sm:flex-row sm:items-center">
        <div>
          <p className="text-xs text-[#A1A1AA]">
            Archive of concluded and completed events. Click any card to view details, registrations, and event photos.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1.5 text-xs font-bold text-emerald-400 tabular-nums">
            {competitions.length} Completed Event{competitions.length === 1 ? '' : 's'}
          </span>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs font-medium text-red-200"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <AdminButton variant="secondary" onClick={() => loadHistory()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </AdminButton>
        </div>
      )}
      <AdminToast message={success} onClose={() => setSuccess('')} />

      {/* Filter Toolbar */}
      <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#1a1a1a] p-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          {/* Search Box */}
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#A1A1AA]" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search completed competitions"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by name or venue..."
              className="h-11 w-full rounded-xl border border-white/10 bg-[#222222] pr-11 pl-10 text-xs text-white placeholder-zinc-400 focus:border-[#F15A24] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear history search"
                className="absolute top-1/2 right-1 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Event Type Filter */}
          <select
            aria-label="Filter by event type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="h-11 rounded-xl border border-white/10 bg-[#222222] px-3 text-xs font-semibold text-white focus:border-[#F15A24] focus:outline-none"
          >
            <option value="ALL">All Event Types</option>
            <option value="Bodybuilding">Bodybuilding</option>
            <option value="Men's Physique">Men's Physique</option>
            <option value="Masters">Masters</option>
            <option value="Women's Competition">Women's Competition</option>
          </select>

          {/* Reset Filters */}
          <AdminButton variant="secondary" onClick={resetFilters}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset Filters
          </AdminButton>
        </div>

        {/* Custom Date Range Row */}
        <div className="flex flex-wrap items-center gap-3 border-t border-white/[0.06] pt-3 text-xs text-[#A1A1AA]">
          <span className="text-[11px] font-semibold tracking-wider text-zinc-300 uppercase">
            Date Range:
          </span>
          <div className="flex items-center gap-2">
            <label htmlFor="history-date-from" className="text-[11px]">From</label>
            <input
              id="history-date-from"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="h-11 rounded-xl border border-white/10 bg-[#222222] px-2.5 text-xs text-white focus:border-[#F15A24] focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="history-date-to" className="text-[11px]">To</label>
            <input
              id="history-date-to"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="h-11 rounded-xl border border-white/10 bg-[#222222] px-2.5 text-xs text-white focus:border-[#F15A24] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {loading ? (
        <div aria-busy="true" aria-label="Loading history" className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((n) => <AdminSkeletonCard key={n} rows={3} />)}
        </div>
      ) : filteredCompetitions.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/15 bg-[#1a1a1a] p-12 text-center">
          <History className="mx-auto h-10 w-10 text-zinc-500" aria-hidden="true" />
          <h3 className="font-display mt-3 text-lg font-bold text-white uppercase">
            {competitions.length > 0 ? 'No Matching Competitions' : 'No Completed Competitions'}
          </h3>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            {competitions.length > 0
              ? 'Try changing your search or date filters to see more events.'
              : 'Only competitions explicitly marked as Completed by an administrator appear in History.'}
          </p>
          {competitions.length > 0 && (
            <AdminButton variant="secondary" onClick={resetFilters} className="mt-4">
              Reset Filters
            </AdminButton>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {filteredCompetitions.map((comp) => (
            <div key={comp.id} className="space-y-2">
              <CompetitionCard competition={comp} />
              <button type="button" onClick={() => restoreCompetition(comp)} className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs font-bold text-white hover:border-[#F15A24]">
                <RotateCcw className="h-4 w-4" /> Restore to active competitions
              </button>
              <label className="ml-2 inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-white/10 px-3 py-2 text-xs font-bold text-white hover:border-[#F15A24]">
                {uploadingId === comp.id ? 'Uploading…' : 'Add event photos'}
                <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" disabled={Boolean(uploadingId)} onChange={(event) => { uploadHistoryPhotos(comp, event.target.files); event.target.value = ''; }} />
              </label>
            </div>
          ))}
        </div>
      )}
      <AdminConfirmDialog
        isOpen={Boolean(restoreTarget)}
        title="Restore competition"
        message={restoreTarget ? `Bring "${restoreTarget.name}" back to active competitions?` : ''}
        confirmLabel="Restore"
        tone="primary"
        busy={restoring}
        onConfirm={confirmRestoreCompetition}
        onCancel={() => setRestoreTarget(null)}
      />
    </div>
  );
}
