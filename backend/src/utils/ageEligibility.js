/** Evaluate the numeric age limits entered in a competition's eligibility field. */
export function checkAgeEligibility(ageEligibility, age, competitionType = '') {
  const rules = String(ageEligibility || '');
  const limits = [];
  const add = (minimum, maximum) => limits.push({ minimum, maximum });

  for (const match of rules.matchAll(/\bbetween\s+(\d+)\s+(?:and|to)\s+(\d+)\b|\b(\d+)\s*(?:-|–|—|to)\s*(\d+)\b/gi)) {
    add(Number(match[1] || match[3]), Number(match[2] || match[4]));
  }
  for (const match of rules.matchAll(/\b(?:above|over|more than|older than)\s+(\d+)\b/gi)) add(Number(match[1]) + 1, Infinity);
  for (const match of rules.matchAll(/\b(?:below|under|less than|younger than)\s+(\d+)\b/gi)) add(-Infinity, Number(match[1]) - 1);
  for (const match of rules.matchAll(/\b(?:at least|minimum|min\.?|from)\s+(\d+)\b|\b(\d+)\s*\+/gi)) add(Number(match[1] || match[2]), Infinity);
  for (const match of rules.matchAll(/\b(?:at most|maximum|max\.?|up to|upto)\s+(\d+)\b/gi)) add(-Infinity, Number(match[1]));
  if (competitionType === 'Masters') add(41, Infinity);

  const numericAge = Number(age);
  if (age === '' || age === null || age === undefined || !Number.isFinite(numericAge)) {
    return { eligible: true, message: '' };
  }
  const eligible = limits.every(({ minimum, maximum }) => numericAge >= minimum && numericAge <= maximum);
  return {
    eligible,
    message: eligible ? '' : `Ineligible: Age must meet ${rules || 'the Masters age requirement (above 40)'}.`,
  };
}
