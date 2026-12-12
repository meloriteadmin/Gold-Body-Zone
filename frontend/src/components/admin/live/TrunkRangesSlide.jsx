import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { apiClient } from '../../../lib/apiClient.js';
import { Banner, IosNavBar, PrimaryButton } from './liveUi.jsx';

export function TrunkRangesSlide({ competition, categories: initialCategories = [], onBack, onDataChanged }) {
  const [categories, setCategories] = useState(initialCategories);
  const [drafts, setDrafts] = useState({});
  const [savingId, setSavingId] = useState('');
  const [flash, setFlash] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    apiClient
      .fetchCategoryBoard(competition.id)
      .then((data) => {
        const list = data.categories || [];
        setCategories(list);
        setDrafts(Object.fromEntries(list.map((c) => [c.id, { start: c.trunkStart ?? '', end: c.trunkEnd ?? '' }])));
      })
      .catch(() => {});
  }, [competition.id]);

  useEffect(() => {
    if (!flash) return undefined;
    const t = window.setTimeout(() => setFlash(''), 3500);
    return () => window.clearTimeout(t);
  }, [flash]);

  const save = async (cat) => {
    const d = drafts[cat.id] || {};
    setSavingId(cat.id);
    setError('');
    try {
      await apiClient.setCategoryTrunkRange(competition.id, cat.id, d.start, d.end);
      setCategories((prev) => prev.map((c) => (c.id === cat.id ? { ...c, trunkStart: Number(d.start), trunkEnd: Number(d.end) } : c)));
      setFlash(`${cat.name}: trunk range ${d.start}–${d.end} saved.`);
      onDataChanged?.();
    } catch (err) {
      setError(err.message || 'Could not save trunk range.');
    } finally {
      setSavingId('');
    }
  };

  return (
    <div className="ios-slide-enter space-y-4">
      <IosNavBar
        backLabel={competition.name}
        onBack={onBack}
        title="Trunk Number Ranges"
        subtitle="Set a separate number range for each category. Ranges cannot overlap."
      />

      {flash && <Banner tone="success" onClose={() => setFlash('')}>{flash}</Banner>}
      {error && <Banner tone="error" onClose={() => setError('')}>{error}</Banner>}

      <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1c1c1e] divide-y divide-white/[0.06]">
        {categories.map((cat) => (
          <div key={cat.id} className="p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-base font-bold text-white">{cat.name}</p>
                <p className="text-xs text-zinc-400">
                  {cat.trunkStart != null ? `Active range: ${cat.trunkStart} – ${cat.trunkEnd}` : 'No range set yet'}
                </p>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <label className="w-24 text-[11px] font-semibold text-zinc-400">
                  From
                  <input
                    type="number"
                    min="1"
                    max="99999"
                    inputMode="numeric"
                    value={drafts[cat.id]?.start ?? ''}
                    onChange={(e) => setDrafts((prev) => ({ ...prev, [cat.id]: { ...prev[cat.id], start: e.target.value } }))}
                    className="mt-1 h-11 w-full rounded-xl border border-white/15 bg-[#141416] px-3 text-sm font-bold text-white focus:border-[#F15A24] focus:outline-none"
                  />
                </label>
                <label className="w-24 text-[11px] font-semibold text-zinc-400">
                  To
                  <input
                    type="number"
                    min="1"
                    max="99999"
                    inputMode="numeric"
                    value={drafts[cat.id]?.end ?? ''}
                    onChange={(e) => setDrafts((prev) => ({ ...prev, [cat.id]: { ...prev[cat.id], end: e.target.value } }))}
                    className="mt-1 h-11 w-full rounded-xl border border-white/15 bg-[#141416] px-3 text-sm font-bold text-white focus:border-[#F15A24] focus:outline-none"
                  />
                </label>
                <PrimaryButton disabled={savingId === cat.id} onClick={() => save(cat)} className="h-11 px-5">
                  {savingId === cat.id ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}
                </PrimaryButton>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
