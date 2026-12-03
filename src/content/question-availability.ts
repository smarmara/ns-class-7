import type { LegalStatusConfig, Question } from './types';

/** Whether a stored question may be shown to a learner today. */
export function isServable(
  question: Pick<Question, 'legalStatus' | 'lawVersion' | 'effectiveTo'>,
  config: LegalStatusConfig,
  now = new Date(),
): boolean {
  if (question.legalStatus !== 'current') return false;
  const version = question.lawVersion ?? config.activeLawVersion;
  if (!config.lawVersions.find((law) => law.id === version)?.inForce) return false;
  if (question.effectiveTo && new Date(question.effectiveTo) < now) return false;
  return true;
}
