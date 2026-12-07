import React from 'react';
import { ScrollText } from 'lucide-react';
import { storySeedById } from '../sim/storySeeds';
import type { WorldState } from '../sim/types';

/** The world's story seed: its title, subtitle and premise, so the player sees what drama is unfolding. */
export const StoryBanner: React.FC<{ world: WorldState; compact?: boolean }> = ({ world, compact }) => {
  if (!world.storySeed) return null;
  const story = storySeedById(world.storySeed);
  return (
    <div className="flex gap-2.5 p-3 rounded border border-amber-300/70 bg-amber-50 text-left" aria-label="World story">
      <ScrollText className="w-4 h-4 mt-0.5 shrink-0 text-amber-800" />
      <div className="space-y-0.5 min-w-0">
        <div className="text-xs font-serif font-semibold text-stone-900">
          {story.title}
          <span className="font-sans font-normal text-stone-500"> · {story.subtitle}</span>
        </div>
        {!compact && <p className="text-[11px] leading-snug text-stone-700">{story.summary}</p>}
        {!compact && (world.storyLog?.length ?? 0) > 0 && (
          <ol className="pt-1 space-y-0.5" aria-label="Story so far">
            {world.storyLog!.map((ch, i) => (
              <li key={`${ch.year}-${ch.phase}`} className="text-[11px] leading-snug text-stone-700">
                <span className="font-semibold text-amber-900">Ch. {i + 1} · Y{ch.year} · {ch.title}.</span> {ch.text}
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
};
