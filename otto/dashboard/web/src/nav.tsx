import type { ReactNode } from 'react';
import { LayoutDashboard, Activity, KanbanSquare, Gavel, BookOpen, GitBranch, ShieldCheck, Bot, Radio, Map, Library, Images, Sparkles, Settings, ListChecks, Search } from 'lucide-react';

export interface NavItem { id: string; label: string; icon: ReactNode; group: 'now' | 'plan' | 'evidence' | 'system'; key?: string; hidden?: boolean }

const i = 'size-4';
export const NAV: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: <LayoutDashboard className={i} aria-hidden />, group: 'now', key: 'o' },
  // second on purpose: the DIRECTOR could not find it as "Otto Loop", eleventh in the row. The route id is unchanged.
  { id: 'otto', label: 'Otto', icon: <Radio className={i} aria-hidden />, group: 'now', key: 'l' },
  { id: 'activity', label: 'Live Activity', icon: <Activity className={i} aria-hidden />, group: 'now', key: 'a' },
  { id: 'decisions', label: 'Decisions', icon: <Gavel className={i} aria-hidden />, group: 'now', key: 'd' },
  { id: 'journal', label: 'Journal', icon: <BookOpen className={i} aria-hidden />, group: 'now', key: 'j' },
  { id: 'board', label: 'Board', icon: <KanbanSquare className={i} aria-hidden />, group: 'plan', key: 'b' },
  { id: 'roadmap', label: 'Roadmap', icon: <Map className={i} aria-hidden />, group: 'plan', key: 'r' },
  { id: 'knowledge', label: 'Bible & Knowledge', icon: <Library className={i} aria-hidden />, group: 'plan', key: 'k' },
  { id: 'git', label: 'Git & Changes', icon: <GitBranch className={i} aria-hidden />, group: 'evidence', key: 'g' },
  { id: 'verification', label: 'Verification', icon: <ShieldCheck className={i} aria-hidden />, group: 'evidence', key: 'v' },
  { id: 'agents', label: 'Agents', icon: <Bot className={i} aria-hidden />, group: 'evidence', key: 'c' },
  { id: 'artifacts', label: 'Artifacts', icon: <Images className={i} aria-hidden />, group: 'evidence', key: 'f' },
  { id: 'assistant', label: 'JARVIS', icon: <Sparkles className={i} aria-hidden />, group: 'evidence', key: 'i' },
  { id: 'search', label: 'Search', icon: <Search className={i} aria-hidden />, group: 'system', hidden: true },
  { id: 'requirements', label: 'Requirements', icon: <ListChecks className={i} aria-hidden />, group: 'system' },
  { id: 'settings', label: 'Settings', icon: <Settings className={i} aria-hidden />, group: 'system', key: 's' },
];

export const GROUP_LABEL: Record<NavItem['group'], string> = { now: 'Today', plan: 'Plan', evidence: 'Evidence', system: 'System' };
