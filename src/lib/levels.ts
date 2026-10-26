/**
 * The two learning-difficulty scales — the frontend mirror of
 * `src/common/domain/levels.py`.
 *
 * Conversation (회화) runs a 1..10 curriculum scale; TOPIK runs the 1..6 exam
 * 급수 (TOPIK I = 1-2, TOPIK II = 3-6). Both are carried in a field named
 * `level`, which is exactly why every selector must name the scale it means
 * instead of inlining a range. Both start at 1; the server sends each
 * category's own maximum, these are the fallbacks.
 */

export const CONVERSATION_LEVEL_MAX = 10;

export const TOPIK_GRADE_MAX = 6;
