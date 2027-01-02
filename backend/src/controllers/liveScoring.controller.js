import {
  cancelHeat,
  closeHeat,
  confirmCategoryWinner,
  confirmOverallChampion,
  getJudgeScoringState,
  getLiveDashboard,
  listLiveCompetitions,
  openHeat,
  regenerateJudgeLink,
  reopenHeat,
  resetLiveScoring,
  resetRankingOverrides,
  saveRankingResults,
  setRound1Qualifiers,
  setRound1Advancements,
  setCategoryPlacements,
  setTitleAwards,
  setAdminVoteTotals,
  setAdminRanking,
  submitJudgeScores,
  undoCategoryWinner,
  undoOverallChampion,
  unlockJudgeSubmission,
} from '../services/liveScoring.service.js';
import {
  getCompetitionCategoryBoard,
  getNextFreeTrunkNumber,
  listAttendanceCompetitions,
  searchAttendanceParticipants,
  searchCompetitionParticipants,
  updateParticipantDetails,
} from '../services/participantAdmin.service.js';

const wrap = (fn) => async (req, res, next) => {
  try {
    const result = await fn(req, res);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
};

// Admin — live scoring
export const listLiveCompetitionsHandler = wrap(async () => ({ competitions: await listLiveCompetitions() }));
export const getLiveDashboardHandler = wrap((req) => getLiveDashboard(req.params.id));
export const openHeatHandler = wrap((req) => openHeat(req.params.id, req.body || {}, req.admin));
export const closeHeatHandler = wrap((req) => closeHeat(req.params.heatId, req.admin));
export const reopenHeatHandler = wrap((req) => reopenHeat(req.params.heatId, req.admin));
export const cancelHeatHandler = wrap((req) => cancelHeat(req.params.heatId, req.admin));
export const unlockJudgeSubmissionHandler = wrap((req) => unlockJudgeSubmission(req.params.heatId, req.params.judgeId));
export const setRound1QualifiersHandler = wrap((req) => setRound1Qualifiers(req.params.id, req.body || {}, req.admin.id));
export const setRound1AdvancementsHandler = wrap((req) => setRound1Advancements(req.params.id, req.body || {}, req.admin));
export const setCategoryPlacementsHandler = wrap((req) => setCategoryPlacements(req.params.id, req.body || {}, req.admin.id));
export const setTitleAwardsHandler = wrap((req) => setTitleAwards(req.params.id, req.body || {}, req.admin.id));
export const setAdminVoteTotalsHandler = wrap((req) => setAdminVoteTotals(req.params.id, req.body || {}, req.admin.id));
export const setAdminRankingHandler = wrap((req) => setAdminRanking(req.params.id, req.body || {}, req.admin));
export const saveRankingResultsHandler = wrap((req) => saveRankingResults(req.params.id, req.params.heatId, req.admin));
export const resetRankingOverridesHandler = wrap((req) => resetRankingOverrides(req.params.id, req.params.heatId, req.admin));
export const confirmCategoryWinnerHandler = wrap((req) => confirmCategoryWinner(req.params.id, req.body || {}, req.admin));
export const undoCategoryWinnerHandler = wrap((req) => undoCategoryWinner(req.params.id, req.params.categoryId, req.query.groupId || null, req.admin));
export const confirmOverallChampionHandler = wrap((req) => confirmOverallChampion(req.params.id, req.body || {}, req.admin));
export const undoOverallChampionHandler = wrap((req) => undoOverallChampion(req.params.id, req.admin));
export const resetLiveScoringHandler = wrap((req) => resetLiveScoring(req.params.id));
export const regenerateJudgeLinkHandler = wrap((req) => regenerateJudgeLink(req.params.id, req.params.judgeId));

// Admin — participants
export const searchParticipantsHandler = wrap((req) =>
  searchCompetitionParticipants(req.params.id, typeof req.query.q === 'string' ? req.query.q : '')
);
export const searchAttendanceParticipantsHandler = wrap((req) => searchAttendanceParticipants(req.query.q, req.query.cursor));
export const listAttendanceCompetitionsHandler = wrap(() => listAttendanceCompetitions());
export const categoryBoardHandler = wrap((req) => getCompetitionCategoryBoard(req.params.id));
export const nextTrunkNumberHandler = wrap((req) => getNextFreeTrunkNumber(req.params.id, req.query.categoryId));
export const updateParticipantHandler = wrap(async (req) => ({
  registration: await updateParticipantDetails(req.params.registrationId, req.body || {}),
}));

// Judge portal (public, token protected)
export const judgeScoringStateHandler = wrap((req) => getJudgeScoringState(req.params.token));
export const judgeSubmitHandler = wrap((req) => submitJudgeScores(req.params.token, req.body || {}));
