import type { CharacterEntry, WhereToReadLink } from '../types/readspace';

export interface ExampleRichSeed {
  matchTerms: string[];
  where_to_read: WhereToReadLink[];
  characters: CharacterEntry[];
}

/**
 * Curated example links & characters for popular titles so moderators can
 * visibly verify Where to Read and Character Gallery sections without fetching
 * any data from external APIs.
 */
export const EXAMPLE_RICH_SEEDS: ExampleRichSeed[] = [
  {
    matchTerms: ['one piece'],
    where_to_read: [
      { label: 'MANGA Plus', url: 'https://mangaplus.shueisha.co.jp/titles/100020' },
      { label: 'VIZ Media', url: 'https://www.viz.com/shonenjump/chapters/one-piece' },
    ],
    characters: [
      { name: 'Monkey D. Luffy', role: 'Captain', image_url: null },
      { name: 'Roronoa Zoro', role: 'Swordsman', image_url: null },
      { name: 'Nami', role: 'Navigator', image_url: null },
      { name: 'Sanji', role: 'Cook', image_url: null },
    ],
  },
  {
    matchTerms: ['solo leveling'],
    where_to_read: [
      { label: 'Tapas', url: 'https://tapas.io/series/solo-leveling-comic' },
      { label: 'Tappytoon', url: 'https://www.tappytoon.com/en/book/solo-leveling-official' },
    ],
    characters: [
      { name: 'Sung Jinwoo', role: 'Protagonist', image_url: null },
      { name: 'Cha Hae-In', role: 'S-Rank Hunter', image_url: null },
      { name: 'Beru', role: 'Shadow Soldier', image_url: null },
      { name: 'Igris', role: 'Shadow Knight', image_url: null },
    ],
  },
  {
    matchTerms: ['frieren', "frieren: beyond journey's end"],
    where_to_read: [
      { label: 'VIZ Media', url: 'https://www.viz.com/frieren-beyond-journeys-end' },
    ],
    characters: [
      { name: 'Frieren', role: 'Mage', image_url: null },
      { name: 'Fern', role: 'Apprentice', image_url: null },
      { name: 'Stark', role: 'Warrior', image_url: null },
      { name: 'Himmel', role: 'Hero', image_url: null },
    ],
  },
  {
    matchTerms: ['omniscient reader', "omniscient reader's viewpoint"],
    where_to_read: [
      {
        label: 'WEBTOON',
        url: 'https://www.webtoons.com/en/action/omniscient-reader/list?title_no=2154',
      },
    ],
    characters: [
      { name: 'Kim Dokja', role: 'Protagonist', image_url: null },
      { name: 'Yoo Joonghyuk', role: 'Regressor', image_url: null },
      { name: 'Han Sooyoung', role: 'Author', image_url: null },
      { name: 'Yoo Sangah', role: 'Companion', image_url: null },
    ],
  },
  {
    matchTerms: ["the hero's savior", 'hero’s savior'],
    where_to_read: [
      { label: 'Tapas', url: 'https://tapas.io/' },
    ],
    characters: [
      { name: 'Aria', role: 'Protagonist', image_url: null },
      { name: 'Kian', role: 'Hero', image_url: null },
    ],
  },
  {
    matchTerms: ['berserk'],
    where_to_read: [
      { label: 'Dark Horse Digital', url: 'https://digital.darkhorse.com/series/331/berserk' },
    ],
    characters: [
      { name: 'Guts', role: 'Black Swordsman', image_url: null },
      { name: 'Griffith', role: 'Band of the Hawk', image_url: null },
      { name: 'Casca', role: 'Commander', image_url: null },
      { name: 'Puck', role: 'Elf', image_url: null },
    ],
  },
  {
    matchTerms: ['tower of god'],
    where_to_read: [
      {
        label: 'WEBTOON',
        url: 'https://www.webtoons.com/en/fantasy/tower-of-god/list?title_no=95',
      },
    ],
    characters: [
      { name: 'Twenty-Fifth Bam', role: 'Irregular', image_url: null },
      { name: 'Khun Aguero Agnes', role: 'Light Bearer', image_url: null },
      { name: 'Rak Wraithraiser', role: 'Spear Bearer', image_url: null },
    ],
  },
];
