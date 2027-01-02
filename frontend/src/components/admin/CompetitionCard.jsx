import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Calendar, Image as ImageIcon, MapPin } from 'lucide-react';
import { AdminStatusBadge } from './AdminUi.jsx';
import { getCompetitionPoster } from '../../utils/competitionHelpers.js';
import { formatDate, formatFee } from '../../utils/formatters.js';

export function CompetitionCard({
  competition,
  to = `/admin/competitions/${competition.id}`,
  actionLabel = 'View details',
  live = false,
}) {
  const posterSrc = getCompetitionPoster(competition);
  const [imgError, setImgError] = useState(false);
  const missingPoster = imgError || !posterSrc;
  const feeText = formatFee(competition.registrationFee);
  const feeMissing = feeText === 'Not Set';
  const dateMissing = !competition.eventDate;
  const venueMissing = !competition.venue;

  const statusTone = live
    ? 'amber'
    : competition.isCompleted
      ? 'grey'
      : competition.isPublished
        ? 'green'
        : 'grey';

  const statusLabel = live
    ? 'Form live'
    : competition.isCompleted
      ? 'Completed'
      : competition.isPublished
        ? 'Published'
        : 'Draft';

  return (
    <Link
      to={to}
      className={`group relative flex h-full cursor-pointer flex-col overflow-hidden rounded-2xl border bg-[#1a1a1a] text-left shadow-lg transition-all duration-200 hover:-translate-y-1 hover:border-[#F15A24]/50 hover:shadow-xl hover:shadow-[#F15A24]/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F15A24] ${
        live ? 'border-[#F15A24]/60 ring-1 ring-[#F15A24]/25' : 'border-white/[0.08]'
      }`}
    >
      {/* Poster Container — always fixed 16:10 aspect ratio */}
      <div className="relative aspect-[16/10] w-full shrink-0 overflow-hidden bg-[#121212]">
        {missingPoster ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-500">
              <ImageIcon className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-0.5">
              <p className="text-[10px] font-semibold tracking-[0.2em] text-zinc-400 uppercase">
                No poster available
              </p>
              <p className="text-[9px] font-medium tracking-[0.16em] text-zinc-500 uppercase">
                Official competition entry
              </p>
            </div>
          </div>
        ) : (
          <img
            src={posterSrc}
            alt={`${competition.name} poster`}
            width="640"
            height="400"
            loading="lazy"
            decoding="async"
            onError={() => setImgError(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        )}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />

        {/* Top Badges Overlay */}
        <div className="absolute top-2.5 right-3 left-3 flex items-center justify-between gap-2">
          <span className="rounded-md border border-black/40 bg-black/60 px-2 py-0.5 text-[11px] font-medium text-[#fb784b] backdrop-blur-md">
            {competition.competitionType}
          </span>
          <AdminStatusBadge tone={statusTone}>{statusLabel}</AdminStatusBadge>
        </div>

        {/* Bottom Fee Overlay */}
        <div className="absolute right-3 bottom-2">
          <span
            className={`font-display text-lg font-extrabold drop-shadow-md tabular-nums ${
              feeMissing ? 'text-amber-300' : 'text-[#F15A24]'
            }`}
          >
            {feeMissing ? 'Fee not set' : feeText}
          </span>
        </div>
      </div>

      {/* Card Body */}
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div>
          <h3 className="font-display text-lg font-bold tracking-wide text-white uppercase transition-colors group-hover:text-[#F15A24]">
            {competition.name}
          </h3>

          {/* Metadata details */}
          <div className="mt-2.5 space-y-1.5 text-xs text-[#A1A1AA]">
            <div className="flex items-center gap-2">
              <Calendar className={`h-3.5 w-3.5 shrink-0 ${dateMissing ? 'text-amber-300' : 'text-[#F15A24]'}`} />
              <span className={dateMissing ? 'font-medium text-amber-300' : ''}>
                {dateMissing ? 'Date not set' : `Date: ${formatDate(competition.eventDate)}`}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <MapPin className={`h-3.5 w-3.5 shrink-0 ${venueMissing ? 'text-amber-300' : 'text-[#F15A24]'}`} />
              <span className={`truncate ${venueMissing ? 'font-medium text-amber-300' : ''}`}>
                {venueMissing ? 'Venue not set' : `Venue: ${competition.venue}`}
              </span>
            </div>
          </div>
        </div>

        {/* Card Footer — pinned to bottom */}
        <div className="mt-auto flex items-center justify-between gap-2 border-t border-white/[0.08] pt-3 text-xs">
          <span className="text-zinc-400 tabular-nums">{competition.registrationStats?.total ?? 0} registrations</span>
          <span className="text-xs font-semibold text-[#fb784b] transition-transform group-hover:translate-x-0.5">
            {actionLabel} →
          </span>
        </div>
      </div>
    </Link>
  );
}
