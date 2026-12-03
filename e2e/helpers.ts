import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { isServable } from '../src/content/question-availability';
import type { LegalStatusConfig, Question } from '../src/content/types';

/**
 * Deterministic mock-test helpers.
 *
 * A mock section discloses nothing until it is submitted, so a test cannot
 * learn the correct answers from the UI. Instead these helpers read the
 * question bank directly (the same files the app bundles) and answer each
 * displayed question by matching its stem text, making any required pass/fail
 * outcome reproducible regardless of which questions the seeded draw picks.
 */

export interface BankQuestion {
  id: string;
  question: string;
  choices: string[];
  correctChoice: number;
  topic: string;
  type: string;
}

export function loadBank(): BankQuestion[] {
  const dataDir = resolve(dirname(fileURLToPath(import.meta.url)), '../data');
  const config = JSON.parse(
    readFileSync(resolve(dataDir, 'exam-config/legal-status.json'), 'utf8'),
  ) as LegalStatusConfig;
  const dir = resolve(dataDir, 'questions');
  const questions: BankQuestion[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const parsed = JSON.parse(readFileSync(resolve(dir, file), 'utf8')) as Question[];
    questions.push(...parsed.filter((question) => isServable(question, config)));
  }
  return questions;
}

/** Choice text exactly as rendered (artwork choices expose their label). */
export async function currentChoiceTexts(page: Page): Promise<string[]> {
  return page.locator('.choice').evaluateAll((els) =>
    els.map((el) => {
      const sr = el.querySelector('.choice-text .sr-only');
      if (sr && sr.textContent?.trim()) return sr.textContent.trim().replace(/\s+/g, ' ');
      const text = el.querySelector('.choice-text');
      return (text?.textContent ?? '').trim().replace(/\s+/g, ' ');
    }),
  );
}

/** Normalise a bank string the same way rendered text is normalised. */
function norm(s: string): string {
  return s.trim().replace(/\s+/g, ' ');
}

/**
 * Resolve the question actually on screen. Several bank questions share the
 * same stem ("What does this sign tell you?"), so the stem alone is
 * ambiguous. The displayed question is the one whose own correct answer text
 * is present among the rendered choices.
 */
async function resolveDisplayedQuestion(
  page: Page,
  bank: Map<string, BankQuestion[]>,
): Promise<{ question: BankQuestion; texts: string[] }> {
  const stem = norm((await page.locator('.question-stem').first().textContent()) ?? '');
  const candidates = bank.get(stem);
  if (!candidates || candidates.length === 0) {
    throw new Error(`Stem not found in bank: ${stem.slice(0, 60)}…`);
  }
  const texts = await currentChoiceTexts(page);
  const onScreen =
    candidates.find((q) => texts.some((t) => t === norm(q.choices[q.correctChoice]!))) ??
    candidates[0]!;
  return { question: onScreen, texts };
}

/** Answer the displayed question correctly (returns the choice index used). */
export async function answerCurrentCorrectly(
  page: Page,
  bank: Map<string, BankQuestion[]>,
): Promise<number> {
  const { question, texts } = await resolveDisplayedQuestion(page, bank);
  const correct = norm(question.choices[question.correctChoice]!);
  const index = texts.findIndex((t) => t === correct);
  if (index < 0) throw new Error(`Correct choice not rendered for: ${question.question.slice(0, 60)}…`);
  await page.locator('.choice').nth(index).click();
  return index;
}

/** Answer the displayed question incorrectly on purpose. */
export async function answerCurrentIncorrectly(
  page: Page,
  bank: Map<string, BankQuestion[]>,
): Promise<number> {
  const { question, texts } = await resolveDisplayedQuestion(page, bank);
  const correct = norm(question.choices[question.correctChoice]!);
  const index = texts.findIndex((t) => t !== correct);
  if (index < 0) throw new Error('No incorrect choice available');
  await page.locator('.choice').nth(index).click();
  return index;
}

/** Complete a whole mock section with the given strategy and submit it. */
export async function completeMockSection(
  page: Page,
  part: string,
  strategy: 'correct' | 'incorrect',
  bank: Map<string, BankQuestion[]>,
): Promise<void> {
  await page.getByRole('button', { name: new RegExp(`Begin ${part}`) }).click();
  for (let i = 0; i < 20; i++) {
    if (strategy === 'correct') await answerCurrentCorrectly(page, bank);
    else await answerCurrentIncorrectly(page, bank);
    if (i < 19) await page.getByRole('button', { name: 'Next', exact: true }).click();
  }
  await page.getByRole('button', { name: new RegExp(`^Submit (?!part)`) }).click();
  await page.getByRole('button', { name: 'Submit part', exact: true }).click();
}

export async function startPracticeExam(page: Page): Promise<void> {
  // The practice exam lives on the Practice tab, so tests navigate there
  // directly.
  await page.goto('/#/practice');
  await page.getByRole('button', { name: 'Start practice exam' }).click();
}

/** Seed a progress object into the origin and reload so the app hydrates it. */
export async function seedProgress(page: Page, progress: unknown): Promise<void> {
  await page.evaluate((json) => {
    localStorage.setItem('ns-class7:progress:v1', json);
  }, JSON.stringify(progress));
  await page.reload();
}

/**
 * Font Awesome Pro icon Kit hosts.
 *
 * The app's only sanctioned off-origin runtime dependency. Pro icon artwork is
 * licensed per seat and cannot be redistributed through a public repository, so
 * those glyphs are fetched from the maintainer's Kit at runtime instead of
 * being bundled. `kit.fontawesome.com` serves the loader; `ka-p.fontawesome.com`
 * serves the payload it then requests.
 *
 * Tests that assert "nothing leaves the origin" use this to exempt exactly
 * those two hosts and nothing else. The icons are decorative — every one sits
 * beside a text label — and `font-awesome-kit.spec.ts` proves the app works
 * when the Kit is blocked entirely.
 */
export function isIconKit(url: string): boolean {
  return /^https:\/\/(?:kit|ka-p)\.fontawesome\.com\//.test(url);
}

/** Blocks the icon Kit for a page, simulating a learner who cannot reach it. */
export async function blockIconKit(page: Page): Promise<void> {
  await page.route('**/*.fontawesome.com/**', (route) => route.abort());
}
