// How many tasks and subtasks you finished today, in this organization, for
// the top bar. Counted the way Home always has: tasks on you, or completed
// with your name on them, and every subtask ticked on those today.
import { useEffect, useState } from 'react';
import { startOfDay, isToday } from 'date-fns';
import { supabase } from './supabase';
import { completions } from './subtasks';
import { isAssignedTo } from './assignees';
import { TASKS_CHANGED } from './events';

export function useDoneToday(userId, myName, teamId) {
  const [tasks, setTasks] = useState(null); // null until the first load
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!userId || !teamId) { setTasks(null); return undefined; }
    let live = true;
    let soon = 0;
    const load = async () => {
      const since = startOfDay(new Date()).toISOString();
      const { data } = await supabase.from('tasks')
        .select('id, status, date_completed, completed_by, subtasks, assignee_id, assignee_ids')
        .eq('team_id', teamId)
        .or(`assignee_ids.cs.{${userId}},assignee_id.eq.${userId},date_completed.gte.${since}`);
      if (live) setTasks(data || []);
    };
    const later = () => { clearTimeout(soon); soon = setTimeout(load, 1500); };
    load();
    window.addEventListener(TASKS_CHANGED, later);
    const ch = supabase.channel(`done-today-${Math.random().toString(36).slice(2, 7)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks', filter: `team_id=eq.${teamId}` }, later)
      .subscribe();
    // Past midnight, today starts again from nothing.
    const clock = setInterval(() => setTick(n => n + 1), 60000);
    return () => {
      live = false; clearTimeout(soon); clearInterval(clock);
      window.removeEventListener(TASKS_CHANGED, later);
      supabase.removeChannel(ch);
    };
  }, [userId, teamId]);

  if (!tasks) return null;
  const me = (myName || '').toLowerCase();
  const mine = tasks.filter(t => isAssignedTo(t, userId)
    || (t.status === 'completed' && me && (t.completed_by || '').toLowerCase().split(',').map(x => x.trim()).includes(me)));
  return completions(mine).filter(c => c.date_completed && isToday(new Date(c.date_completed))).length;
}
