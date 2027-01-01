import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, CalendarDays, Gavel, Loader2, MapPin } from 'lucide-react';
import { AdminEmptyState, AdminPageHeader, humanizeError } from '../components/admin/AdminUi.jsx';
import { apiClient } from '../lib/apiClient.js';
import { formatDate } from '../utils/formatters.js';

export function JudgingControlRoom1DetailPage() {
  const { competitionId } = useParams();
  const [competition, setCompetition] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    apiClient
      .fetchLiveDashboard(competitionId)
      .then((data) => {
        if (!cancelled) {
          setCompetition(data.competition || null);
          setError('');
        }
      })
      .catch((err) => {
        if (!cancelled) setError(humanizeError(err.message, 'Could not load competition.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [competitionId]);

  return (
    <div className="ios-slide-enter w-full space-y-6">
      <AdminPageHeader description="Manage check-in, judges and scoring." />

      <div className="space-y-4">
        <Link
          to="/admin/judging"
          className="inline-flex items-center gap-1.5 rounded-lg px-1 py-1 text-xs font-semibold text-zinc-300 transition-colors hover:text-[#fb784b]"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          All competitions
        </Link>

        {loading ? (
          <div className="flex items-center justify-center rounded-2xl border border-white/10 bg-[#171717] py-20">
            <Loader2 className="h-6 w-6 animate-spin text-[#F15A24]" aria-hidden="true" />
          </div>
        ) : error ? (
          <div role="alert" className="flex items-center gap-2 rounded-2xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
            {error}
          </div>
        ) : (
          <div className="space-y-6">
            <section className="rounded-2xl border border-white/10 bg-[#1a1a1a] p-5 sm:p-6">
              <h2 className="font-display text-3xl leading-none font-extrabold tracking-wide text-white uppercase sm:text-4xl">
                {competition?.name || 'Competition'}
              </h2>
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-zinc-400">
                <span className="inline-flex items-center gap-1.5">
                  <CalendarDays className="size-4 text-[#fb784b]" aria-hidden="true" />
                  {competition?.eventDate ? formatDate(competition.eventDate) : 'Date to be set'}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="size-4 text-[#fb784b]" aria-hidden="true" />
                  {competition?.venue || 'Venue to be set'}
                </span>
              </div>
            </section>

            <AdminEmptyState
              icon={Gavel}
              title="Judging tools coming soon"
              description="This competition’s new judging workspace will be added here."
            />
          </div>
        )}
      </div>
    </div>
  );
}
