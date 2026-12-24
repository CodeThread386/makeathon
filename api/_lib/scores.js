// Turns score cards into standings. A judge's total for a team is the sum of the categories in that phase; a team's
// phase score is the average of its judges; the overall score adds the phases up.
import { db } from './db.js';

const round = (n) => Math.round(n * 100) / 100;

export async function loadScoring() {
  const sql = db();
  const [phases, categories, cards] = await Promise.all([
    sql`SELECT id, name, position, status, only_teams FROM phases ORDER BY position, id`,
    sql`SELECT id, phase_id, name, max_marks, position FROM categories ORDER BY position, id`,
    sql`SELECT s.judge_id, s.phase_id, s.team_id, s.marks, s.submitted, s.submitted_at, j.name AS judge, t.name AS team, t.team_no
        FROM scorecards s JOIN judges j ON j.id = s.judge_id JOIN teams t ON t.id = s.team_id`,
  ]);
  return {
    phases: phases.map((p) => ({
      id: p.id, name: p.name, position: p.position, status: p.status, onlyTeams: p.only_teams,
      categories: categories.filter((c) => c.phase_id === p.id).map((c) => ({ id: c.id, name: c.name, max: c.max_marks })),
    })),
    cards: cards.map((c) => ({
      judgeId: c.judge_id, judge: c.judge, phaseId: c.phase_id, teamId: c.team_id, team: c.team, teamNo: c.team_no,
      marks: c.marks || {}, submitted: c.submitted === true, submittedAt: c.submitted_at,
    })),
  };
}

export const cardTotal = (phase, marks) => round(phase.categories.reduce((sum, c) => sum + (Number(marks[c.id]) || 0), 0));

// scope: 'overall' or a phase id. Only submitted cards count.
export function standings({ phases, cards }, scope = 'overall') {
  const wanted = phases.filter((p) => (scope === 'overall' ? p.status !== 'draft' : p.id === Number(scope)));
  const teams = new Map();
  for (const phase of wanted) {
    const byTeam = new Map();
    for (const card of cards) {
      if (card.phaseId !== phase.id || !card.submitted) continue;
      if (!byTeam.has(card.teamId)) byTeam.set(card.teamId, []);
      byTeam.get(card.teamId).push(card);
    }
    for (const [teamId, list] of byTeam) {
      const average = list.reduce((sum, c) => sum + cardTotal(phase, c.marks), 0) / list.length;
      const row = teams.get(teamId) || { teamId, team: list[0].team, teamNo: list[0].teamNo, score: 0 };
      row.score += average;
      teams.set(teamId, row);
    }
  }
  const rows = [...teams.values()].map((r) => ({ ...r, score: round(r.score) })).sort((a, b) => b.score - a.score || a.teamNo - b.teamNo);
  // equal scores share a position
  rows.forEach((r, i) => { r.rank = i && rows[i - 1].score === r.score ? rows[i - 1].rank : i + 1; });
  return rows;
}
