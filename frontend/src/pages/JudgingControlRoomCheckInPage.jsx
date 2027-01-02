import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { AdminPageHeader, humanizeError } from '../components/admin/AdminUi.jsx';
import { CheckInSlide } from '../components/admin/live/CheckInSlide.jsx';
import { apiClient } from '../lib/apiClient.js';

export function JudgingControlRoomCheckInPage() {
  const { competitionId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const categoryId = searchParams.get('categoryId') || '';
  const [competition, setCompetition] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiClient.fetchLiveDashboard(competitionId);
      setCompetition(data.competition || null);
      setError('');
    } catch (err) {
      setError(humanizeError(err.message, 'Could not load competition.'));
    } finally {
      setLoading(false);
    }
  }, [competitionId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleBack = () => {
    if (categoryId) {
      navigate(`/admin/judging/${competitionId}/${categoryId}`);
    } else {
      navigate(`/admin/judging/${competitionId}`);
    }
  };

  return (
    <div className="ios-slide-enter w-full space-y-5">
      <AdminPageHeader description="Manage check-in, judges and scoring." />
      {loading && !competition ? (
        <div className="flex items-center justify-center rounded-2xl border border-white/10 bg-[#171717] py-20">
          <Loader2 className="h-6 w-6 animate-spin text-[#F15A24]" aria-hidden="true" />
        </div>
      ) : error || !competition ? (
        <div role="alert" className="flex items-center gap-2 rounded-2xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
          {error || 'Competition not found.'}
        </div>
      ) : (
        <CheckInSlide
          competition={competition}
          initialCategoryId={categoryId}
          onBack={handleBack}
          onChanged={() => window.dispatchEvent(new Event('admin-data-changed'))}
        />
      )}
    </div>
  );
}
