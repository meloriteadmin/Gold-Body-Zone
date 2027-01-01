import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Gavel, Loader2 } from 'lucide-react';
import { AdminEmptyState, AdminPageHeader, humanizeError } from '../components/admin/AdminUi.jsx';
import { apiClient } from '../lib/apiClient.js';

export function JudgingControlRoom1CategoryPage() {
  const { competitionId, categoryId } = useParams();
  const [competitionName, setCompetitionName] = useState('');
  const [categoryName, setCategoryName] = useState('');
  const [readyCount, setReadyCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    apiClient
      .fetchLiveDashboard(competitionId)
      .then((data) => {
        if (cancelled) return;
        setCompetitionName(data.competition?.name || 'Competition');
        const cat = (data.categories || []).find((c) => c.id === categoryId);
        setCategoryName(cat?.name || 'Category');
        setReadyCount(cat?.eligibleCount ?? 0);
        setError('');
      })
      .catch((err) => {
        if (!cancelled) setError(humanizeError(err.message, 'Could not load category.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [competitionId, categoryId]);

  return (
    <div className="ios-slide-enter w-full space-y-6">
      <AdminPageHeader description="Manage check-in, judges and scoring." />

      <div className="space-y-4">
        <Link
          to={`/admin/judging/${competitionId}`}
          className="inline-flex items-center gap-1.5 rounded-lg px-1 py-1 text-xs font-semibold text-zinc-300 transition-colors hover:text-[#fb784b]"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          {competitionName || 'Back to competition'}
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
                {categoryName}
              </h2>
              <p className="mt-2 text-sm text-zinc-400 tabular-nums">
                {readyCount} verified and ready
              </p>
            </section>

            <AdminEmptyState
              icon={Gavel}
              title="Round tools coming soon"
              description="Elimination, Ranking, Title round, and participants tools will appear here."
            />
          </div>
        )}
      </div>
    </div>
  );
}
