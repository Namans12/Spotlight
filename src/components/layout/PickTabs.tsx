import { Sparkles, Swords } from 'lucide-react';
import { NavTabs } from './NavTabs';

const TABS = [
  { to: '/tonight', label: 'Picks for you', icon: <Sparkles size={16} /> },
  { to: '/duel', label: 'This or that', icon: <Swords size={16} /> },
];

/** Two ways to answer the same question, kept in one place. */
export function PickTabs() {
  return <NavTabs aria-label="Ways to pick" tabs={TABS} />;
}
