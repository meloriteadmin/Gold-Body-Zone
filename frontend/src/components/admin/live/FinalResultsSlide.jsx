import { Printer, Trophy } from 'lucide-react';
import { formatDate } from '../../../utils/formatters.js';
import {
  GhostButton,
  IosNavBar,
  SectionCard,
  TrunkBadge,
  participantLabel,
} from './liveUi.jsx';

function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
}

export function FinalResultsSlide({ dash, onBack }) {
  const { competition, round1, round2, overallTitleAwards = [], titleAwards = [] } = dash;
  const displayAwards = overallTitleAwards.length ? overallTitleAwards : titleAwards;
  const qualified = round1.divisions.filter(
    (d) => d.qualifiers.length || d.placements?.length || d.categoryTitleAwards?.length
  );

  return (
    <div id="live-final-results" className="ios-slide-enter space-y-4">
      <div className="print:hidden">
        <IosNavBar
          backLabel={competition.name}
          onBack={onBack}
          title="Final Results"
          subtitle="Printable summary of titles, finals ranking, and category prizes."
          right={(
            <GhostButton onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5" /> Print
            </GhostButton>
          )}
        />
      </div>

      <SectionCard
        title={`${competition.name} — Official Results`}
        subtitle={`${competition.venue || ''} ${competition.eventDate ? `· ${formatDate(competition.eventDate)}` : ''}`}
        icon={Trophy}
      >
        <div className="grid items-start gap-5 xl:grid-cols-2">
          <div>
            <p className="mb-2 text-[11px] font-bold tracking-wider text-[#F15A24] uppercase">Overall Titles</p>
            {displayAwards.length === 0 ? (
              <p className="text-xs text-zinc-500">No overall titles awarded yet.</p>
            ) : (
              <div className="space-y-2">
                {displayAwards.map((a, idx) => (
                  <div
                    key={`${a.categoryId || 'ALL'}:${a.title}`}
                    className={`flex items-center gap-3 rounded-2xl border p-3.5 ${
                      idx === 0
                        ? 'border-[#F15A24]/50 bg-[#F15A24]/10'
                        : 'border-white/10 bg-[#1c1c1e]'
                    }`}
                  >
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold ${
                        idx === 0 ? 'bg-[#F15A24] text-white' : 'bg-white/10 text-zinc-200'
                      }`}
                    >
                      {ordinal(idx + 1)}
                    </div>
                    {a.participant?.trunkNumber != null && <TrunkBadge value={a.participant.trunkNumber} size="sm" />}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-white">{a.participant ? a.participant.participantName : 'Removed participant'}</p>
                      <p className="truncate text-[11px] text-zinc-400">{a.participant?.gymName || '—'} · {a.participant?.categoryName || '—'}</p>
                    </div>
                    <span className={`shrink-0 rounded-xl px-2.5 py-1 text-[11px] font-bold uppercase ${idx === 0 ? 'bg-[#F15A24]/20 text-[#F15A24]' : 'bg-emerald-500/15 text-emerald-300'}`}>
                      {a.title}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <p className="mb-2 text-[11px] font-bold tracking-wider text-[#F15A24] uppercase">Finals Ranking</p>
            {!round2?.results ? (
              <p className="text-xs text-zinc-500">No Finals ranking round completed yet.</p>
            ) : (
              <ol className="space-y-1.5">
                {round2.results.rows.map((r) => (
                  <li key={r.registrationId} className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-[#141416] px-3 py-2 text-sm">
                    <span className="w-8 font-display text-xl font-extrabold text-white">{r.position}</span>
                    <TrunkBadge value={r.participant?.trunkNumber} size="sm" />
                    <span className="font-bold text-white">{r.participant?.participantName}</span>
                    <span className="text-xs text-zinc-500">{r.participant?.categoryName} · {r.participant?.gymName}</span>
                    {r.isTied && <span className="ml-auto text-[10px] font-bold text-amber-300">TIED</span>}
                  </li>
                ))}
              </ol>
            )}
          </div>

          <div className="xl:col-span-2">
            <p className="mb-2 text-[11px] font-bold tracking-wider text-[#F15A24] uppercase">Category Winners &amp; Top Performers</p>
            {qualified.length === 0 ? (
              <p className="text-xs text-zinc-500">No category winners confirmed yet.</p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {qualified.map((d) => (
                  <div key={d.divisionKey} className="rounded-xl border border-white/[0.06] bg-[#141416] p-3">
                    <p className="text-[10px] font-bold tracking-wider text-zinc-400 uppercase">
                      {d.categoryName}{d.groupName ? ` · ${d.groupName}` : ''}
                    </p>
                    {d.placements?.map((person, index) => (
                      <p key={person.id} className="mt-1 text-sm text-white">
                        <strong>{ordinal(index + 1)} place:</strong> {participantLabel(person)}
                      </p>
                    ))}
                    {d.categoryTitleAwards?.map((a) => (
                      <p key={a.title} className="mt-1 text-xs text-emerald-300">
                        <strong>{a.title}:</strong> {participantLabel(a.participant)}
                      </p>
                    ))}
                    {d.qualifiers.map((q) => (
                      <p key={q.id} className="mt-1 text-sm font-bold text-[#F15A24]">
                        Top Performer: {participantLabel(q)}
                      </p>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
