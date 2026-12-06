import { SeededRNG } from './rng';
import type { ClanDraft, StorySeedId, StorySeedSpec } from './types';

export const WORLD_STORY_SEEDS: StorySeedSpec[] = [
  {
    id: 'iron_valley',
    title: 'The Iron-Starved Valley',
    subtitle: 'Scarcity & Mountain Claim',
    summary: 'Lowland plains lack ore; all iron and granite sit in a single towering massif, pulling clans into trade or conflict over mountain mines.',
    massifCount: 1,
    massifSpan: 3,
    forestDensity: 0.36,
    predatorDensity: 1,
  },
  {
    id: 'red_ford_crowns',
    title: 'The Two Crowns of Red Ford',
    subtitle: 'Rival River Strongholds',
    summary: 'Two proud dynasties face each other across a wide stone ford, eyeing every bridge, toll, and border watchtower.',
    massifCount: 2,
    massifSpan: 2,
    forestDensity: 0.34,
    riverWidthBonus: true,
    predatorDensity: 1,
  },
  {
    id: 'long_winter',
    title: "The Long Winter's Granary",
    subtitle: 'Frost & Hearth Survival',
    summary: 'The chronicles open in biting Autumn chill; clans with full granaries and tight timber stores endure while exposed huts suffer.',
    startingSeason: 'Autumn',
    massifCount: 1,
    massifSpan: 3,
    forestDensity: 0.32,
    predatorDensity: 1.2,
  },
  {
    id: 'wolf_timberlands',
    title: 'The Wolf-Haunted Timberlands',
    subtitle: 'Dense Woods & Apex Dens',
    summary: 'Deep ancient forests yield rich timber and game, but territorial wolf packs and bears stalk any woodcutter straying near their dens.',
    massifCount: 1,
    massifSpan: 2,
    forestDensity: 0.56,
    predatorDensity: 2,
  },
  {
    id: 'floodplain_saga',
    title: 'The Floodplain Saga',
    subtitle: 'Clay Banks & River Barges',
    summary: 'Braided rivers and fertile marshes favour longships, docks, and clay workshops while forcing towns to bridge rising waters.',
    massifCount: 1,
    massifSpan: 2,
    forestDensity: 0.3,
    riverWidthBonus: true,
    predatorDensity: 0.9,
  },
  {
    id: 'scholars_awakening',
    title: "The Scholar's Awakening",
    subtitle: 'Knowledge & Era Leap',
    summary: 'Curious scholars and artisans compete to raise schoolhouses and scriptoriums, driving a renaissance of craft and diplomacy.',
    massifCount: 2,
    massifSpan: 2,
    forestDensity: 0.4,
    predatorDensity: 0.8,
  },
  {
    id: 'high_crag_gold',
    title: 'The Gold Rush of High Crag',
    subtitle: 'Glittering Peaks & Outposts',
    summary: 'Twin granite massifs glitter with deep gold veins, tempting ambitious pioneers to carve perilous mountain mines.',
    massifCount: 2,
    massifSpan: 3,
    forestDensity: 0.34,
    predatorDensity: 1.1,
  },
  {
    id: 'broken_oath',
    title: 'The Broken Oath',
    subtitle: 'Feud & Bloodline Memory',
    summary: 'An old betrayal poisons relations between two rival houses, testing whether marriage, trade, or steel settles the score.',
    massifCount: 1,
    massifSpan: 3,
    forestDensity: 0.38,
    predatorDensity: 1.1,
  },
  {
    id: 'dragons_shadow',
    title: "The Dragon's Shadow",
    subtitle: 'Wyrm Peak & Peril',
    summary: 'A soaring wyrm circles the high crags above the valley, periodically descending upon exposed livestock and unguarded stone keeps.',
    massifCount: 1,
    massifSpan: 3,
    forestDensity: 0.35,
    predatorDensity: 1.4,
    dragonLair: true,
  },
  {
    id: 'frontier_pioneers',
    title: 'The Frontier Pioneers',
    subtitle: 'Sparse Groves & Dirt Roads',
    summary: 'Small pioneer bands begin on dirt roads with lean stone reserves, racing to claim groves, clay pits, and distant mountain outposts.',
    massifCount: 2,
    massifSpan: 2,
    forestDensity: 0.28,
    predatorDensity: 1,
  },
];

export function storySeedById(id?: StorySeedId): StorySeedSpec {
  return WORLD_STORY_SEEDS.find((s) => s.id === id) ?? WORLD_STORY_SEEDS[0];
}

export function pickStorySeedForRng(rng: SeededRNG): StorySeedSpec {
  return rng.pick(WORLD_STORY_SEEDS);
}

export function storyStarterDrafts(storyId: StorySeedId): ClanDraft[] {
  switch (storyId) {
    case 'red_ford_crowns':
      return [
        {
          name: 'Redcrown',
          color: '#dc2626',
          emblem: 'crown',
          startingSize: 15,
          homeTerrain: 'grassland',
          temperament: { aggression: 70, ambition: 80, loyalty: 72, openness: 36, piety: 48, industry: 76, cunning: 58 },
          culture: { wayOfLife: 'Smiths', government: 'Hereditary chief', values: 'Honour' },
        },
        {
          name: 'Fordwatch',
          color: '#2563eb',
          emblem: 'sword',
          startingSize: 15,
          homeTerrain: 'grassland',
          temperament: { aggression: 66, ambition: 74, loyalty: 78, openness: 44, piety: 52, industry: 74, cunning: 48 },
          culture: { wayOfLife: 'Farmers', government: 'Warlord', values: 'Honour' },
        },
        {
          name: 'Rivertrade',
          color: '#059669',
          emblem: 'wave',
          startingSize: 13,
          homeTerrain: 'coast',
          temperament: { aggression: 30, ambition: 56, loyalty: 64, openness: 84, piety: 40, industry: 70, cunning: 64 },
          culture: { wayOfLife: 'Traders', government: 'Elected head', values: 'Wealth' },
        },
      ];
    case 'scholars_awakening':
      return [
        {
          name: 'Owlspire',
          color: '#4f46e5',
          emblem: 'owl',
          startingSize: 14,
          homeTerrain: 'grassland',
          temperament: { aggression: 28, ambition: 68, loyalty: 74, openness: 82, piety: 54, industry: 82, cunning: 55 },
          culture: { wayOfLife: 'Traders', government: 'Elder council', values: 'Knowledge' },
        },
        {
          name: 'Sunscroll',
          color: '#d97706',
          emblem: 'sun',
          startingSize: 14,
          homeTerrain: 'hills',
          temperament: { aggression: 36, ambition: 70, loyalty: 70, openness: 74, piety: 64, industry: 80, cunning: 45 },
          culture: { wayOfLife: 'Smiths', government: 'Elected head', values: 'Knowledge' },
        },
        {
          name: 'Oakquill',
          color: '#059669',
          emblem: 'oak',
          startingSize: 13,
          homeTerrain: 'forest',
          temperament: { aggression: 44, ambition: 58, loyalty: 78, openness: 64, piety: 58, industry: 74, cunning: 38 },
          culture: { wayOfLife: 'Hunters', government: 'Elder council', values: 'Family' },
        },
      ];
    case 'broken_oath':
      return [
        {
          name: 'Oathkeeper',
          color: '#059669',
          emblem: 'stag',
          startingSize: 15,
          homeTerrain: 'grassland',
          temperament: { aggression: 60, ambition: 65, loyalty: 88, openness: 40, piety: 65, industry: 76, cunning: 30 },
          culture: { wayOfLife: 'Farmers', government: 'Hereditary chief', values: 'Honour' },
        },
        {
          name: 'Blackthorn',
          color: '#dc2626',
          emblem: 'wolf',
          startingSize: 15,
          homeTerrain: 'hills',
          temperament: { aggression: 76, ambition: 78, loyalty: 55, openness: 30, piety: 35, industry: 78, cunning: 78 },
          culture: { wayOfLife: 'Miners', government: 'Warlord', values: 'Wealth' },
        },
        {
          name: 'Saltwind',
          color: '#0891b2',
          emblem: 'anchor',
          startingSize: 13,
          homeTerrain: 'coast',
          temperament: { aggression: 38, ambition: 60, loyalty: 66, openness: 80, piety: 44, industry: 72, cunning: 56 },
          culture: { wayOfLife: 'Seafarers', government: 'Elected head', values: 'Freedom' },
        },
      ];
    case 'wolf_timberlands':
      return [
        {
          name: 'Wolfbane',
          color: '#059669',
          emblem: 'wolf',
          startingSize: 15,
          homeTerrain: 'forest',
          temperament: { aggression: 58, ambition: 62, loyalty: 78, openness: 54, piety: 50, industry: 78, cunning: 46 },
          culture: { wayOfLife: 'Hunters', government: 'Elder council', values: 'Family' },
        },
        {
          name: 'Briarforge',
          color: '#d97706',
          emblem: 'hammer',
          startingSize: 14,
          homeTerrain: 'hills',
          temperament: { aggression: 62, ambition: 72, loyalty: 70, openness: 44, piety: 42, industry: 84, cunning: 44 },
          culture: { wayOfLife: 'Smiths', government: 'Warlord', values: 'Honour' },
        },
        {
          name: 'Mossbrook',
          color: '#2563eb',
          emblem: 'oak',
          startingSize: 13,
          homeTerrain: 'grassland',
          temperament: { aggression: 34, ambition: 56, loyalty: 74, openness: 78, piety: 60, industry: 74, cunning: 36 },
          culture: { wayOfLife: 'Farmers', government: 'Elected head', values: 'Family' },
        },
      ];
    default:
      return [
        {
          name: 'Sunmeadow',
          color: '#059669',
          emblem: 'wheat',
          startingSize: 15,
          homeTerrain: 'grassland',
          temperament: { aggression: 26, ambition: 58, loyalty: 76, openness: 82, piety: 55, industry: 74, cunning: 25 },
          culture: { wayOfLife: 'Farmers', government: 'Elected head', values: 'Family' },
        },
        {
          name: 'Ironpeak',
          color: '#dc2626',
          emblem: 'hammer',
          startingSize: 14,
          homeTerrain: 'hills',
          temperament: { aggression: 70, ambition: 78, loyalty: 68, openness: 34, piety: 42, industry: 84, cunning: 52 },
          culture: { wayOfLife: 'Miners', government: 'Warlord', values: 'Honour' },
        },
        {
          name: 'Saltwind',
          color: '#2563eb',
          emblem: 'anchor',
          startingSize: 13,
          homeTerrain: 'coast',
          temperament: { aggression: 44, ambition: 66, loyalty: 60, openness: 76, piety: 38, industry: 68, cunning: 64 },
          culture: { wayOfLife: 'Seafarers', government: 'Hereditary chief', values: 'Wealth' },
        },
      ];
  }
}
