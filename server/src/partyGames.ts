import crypto from 'node:crypto';

export type PartyGameKind =
  | 'truth_dare'
  | 'would_rather'
  | 'movie_trivia'
  | 'guess_movie'
  | 'quick_poll'
  | 'guess_song'
  | 'charades';

export interface PartyGameRecord {
  id: string;
  kind: PartyGameKind;
  round: number;
  prompt: string;
  subPrompt?: string;
  options?: string[];
  optionVotes?: Record<string, string[]>;
  correctIndex?: number;
  answerKey?: string;
  revealed?: boolean;
  activeActorId?: string;
  activeActorName?: string;
  scores: Record<string, number>;
  winnerName?: string;
  roundStartedAt: number;
}

const TRUTH_OR_DARE_PROMPTS = [
  { mode: 'TRUTH', text: 'What is a guilty-pleasure movie or show you can rewatch any time?' },
  { mode: 'DARE', text: 'Send your next chat reaction using only 3 emojis that match this scene!' },
  { mode: 'TRUTH', text: 'Which character from a movie would you trust most in a zombie apocalypse?' },
  { mode: 'DARE', text: 'Do your best 5-second dramatic movie trailer voice in voice chat or chat!' },
  { mode: 'TRUTH', text: 'What movie ending surprised you the most on first watch?' },
  { mode: 'DARE', text: 'Pick the next video in the queue and hype it up like a red-carpet host!' },
];

const WOULD_RATHER_PROMPTS = [
  {
    prompt: 'Watch one epic 3-hour movie in IMAX or binge an entire 10-episode season at home?',
    options: ['3-hour IMAX spectacle', '10-episode binge marathon'],
  },
  {
    prompt: 'Have unlimited movie theater popcorn forever or always get front-row concert tickets?',
    options: ['Unlimited theater popcorn', 'Front-row concert passes'],
  },
  {
    prompt: 'Live inside a sci-fi galaxy far away or a cozy fantasy village?',
    options: ['Sci-fi galaxy explorer', 'Cozy fantasy village'],
  },
  {
    prompt: 'Mute all spoilers for a year or know every plot twist 5 minutes early?',
    options: ['Zero spoilers ever', 'Know twists 5m early'],
  },
];

const MOVIE_TRIVIA_PROMPTS = [
  {
    prompt: 'Which animated film was the first feature-length movie created entirely with CGI?',
    options: ['Shrek', 'Toy Story', 'Finding Nemo', 'Monsters, Inc.'],
    correctIndex: 1,
  },
  {
    prompt: 'In "Inception", what object does Cobb use as his personal totem?',
    options: ['A chess piece', 'A spinning top', 'A weighted die', 'A pocket watch'],
    correctIndex: 1,
  },
  {
    prompt: 'Which studio created the open-source animated short "Big Buck Bunny"?',
    options: ['Pixar', 'Blender Foundation', 'Aardman', 'DreamWorks'],
    correctIndex: 1,
  },
  {
    prompt: 'What is the fictional metal used to forge Captain America’s shield?',
    options: ['Adamantium', 'Vibranium', 'Beskar', 'Mithril'],
    correctIndex: 1,
  },
  {
    prompt: 'Which 2019 South Korean thriller became the first non-English Best Picture Oscar winner?',
    options: ['Oldboy', 'Minari', 'Parasite', 'Train to Busan'],
    correctIndex: 2,
  },
];

const GUESS_MOVIE_PROMPTS = [
  { clue: '🦁 👑 🌅 🐗', answer: 'The Lion King', hint: '1994 animated classic' },
  { clue: '🕷️ 🧑 🕸️ 🗽', answer: 'Spider-Man', hint: 'Friendly neighborhood hero' },
  { clue: '🚢 🧊 🎻 💔', answer: 'Titanic', hint: 'Unsinkable romance' },
  { clue: '🦖 🌴 🚙 ⚡', answer: 'Jurassic Park', hint: 'Welcome to the island' },
  { clue: '🚀 👨‍🚀 🕳️ ⏳', answer: 'Interstellar', hint: 'Beyond the wormhole' },
  { clue: '🧙‍♂️ 💍 🌋 🧝', answer: 'Lord of the Rings', hint: 'One ring to rule them all' },
];

const GUESS_SONG_PROMPTS = [
  { clue: '"Is this the real life? Is this just fantasy?"', answer: 'Bohemian Rhapsody', hint: 'Queen (1975)' },
  { clue: '"Cause baby, you’re a firework!"', answer: 'Firework', hint: 'Katy Perry' },
  { clue: '"Never gonna give you up, never gonna let you down"', answer: 'Never Gonna Give You Up', hint: 'Rick Astley' },
  { clue: '"Hello from the other side"', answer: 'Hello', hint: 'Adele' },
  { clue: '"I’m blinded by the lights"', answer: 'Blinding Lights', hint: 'The Weeknd' },
];

const CHARADES_PROMPTS = [
  'Opening a stubborn jar of popcorn during a cliffhanger',
  'Dodging lasers in a spy heist scene',
  'Scoring the winning goal in slow motion',
  'Trying not to scream during a jump scare',
  'Playing an imaginary guitar solo on stage',
  'Surfing a giant wave while holding a soda',
];

export function buildGameRound(
  kind: PartyGameKind,
  round: number,
  prevScores: Record<string, number>,
  members: Array<{ id: string; name: string }>
): PartyGameRecord {
  const id = crypto.randomUUID().slice(0, 10);
  const actor = members.length > 0 ? members[(round - 1) % members.length] : undefined;
  const now = Date.now();

  if (kind === 'truth_dare') {
    const pick = TRUTH_OR_DARE_PROMPTS[(round - 1) % TRUTH_OR_DARE_PROMPTS.length];
    return {
      id,
      kind,
      round,
      prompt: pick.text,
      subPrompt: `${pick.mode}${actor ? ` · Spotlight: ${actor.name}` : ''}`,
      activeActorId: actor?.id,
      activeActorName: actor?.name,
      scores: prevScores,
      roundStartedAt: now,
    };
  }

  if (kind === 'would_rather') {
    const pick = WOULD_RATHER_PROMPTS[(round - 1) % WOULD_RATHER_PROMPTS.length];
    return {
      id,
      kind,
      round,
      prompt: pick.prompt,
      subPrompt: 'Vote live with the room',
      options: pick.options,
      optionVotes: { '0': [], '1': [] },
      scores: prevScores,
      roundStartedAt: now,
    };
  }

  if (kind === 'movie_trivia') {
    const pick = MOVIE_TRIVIA_PROMPTS[(round - 1) % MOVIE_TRIVIA_PROMPTS.length];
    return {
      id,
      kind,
      round,
      prompt: pick.prompt,
      subPrompt: 'Pick the right answer for +100 pts',
      options: pick.options,
      optionVotes: { '0': [], '1': [], '2': [], '3': [] },
      correctIndex: pick.correctIndex,
      revealed: false,
      scores: prevScores,
      roundStartedAt: now,
    };
  }

  if (kind === 'guess_movie') {
    const pick = GUESS_MOVIE_PROMPTS[(round - 1) % GUESS_MOVIE_PROMPTS.length];
    return {
      id,
      kind,
      round,
      prompt: pick.clue,
      subPrompt: `Hint: ${pick.hint}`,
      answerKey: pick.answer,
      revealed: false,
      scores: prevScores,
      roundStartedAt: now,
    };
  }

  if (kind === 'guess_song') {
    const pick = GUESS_SONG_PROMPTS[(round - 1) % GUESS_SONG_PROMPTS.length];
    return {
      id,
      kind,
      round,
      prompt: pick.clue,
      subPrompt: `Artist hint: ${pick.hint}`,
      answerKey: pick.answer,
      revealed: false,
      scores: prevScores,
      roundStartedAt: now,
    };
  }

  if (kind === 'charades') {
    const pick = CHARADES_PROMPTS[(round - 1) % CHARADES_PROMPTS.length];
    return {
      id,
      kind,
      round,
      prompt: actor ? `${actor.name} is acting out a scene!` : 'Act out the scene!',
      subPrompt: 'First friend to guess correctly earns +100 pts',
      answerKey: pick,
      revealed: false,
      activeActorId: actor?.id,
      activeActorName: actor?.name,
      scores: prevScores,
      roundStartedAt: now,
    };
  }

  return {
    id,
    kind: 'quick_poll',
    round,
    prompt: 'What vibe should we queue up next?',
    subPrompt: 'Quick room vote',
    options: ['Action / Sci-Fi', 'Comedy Clips', 'Music Video Mix', 'Live Highlights'],
    optionVotes: { '0': [], '1': [], '2': [], '3': [] },
    scores: prevScores,
    roundStartedAt: now,
  };
}

export function serializeGameForMember(game: PartyGameRecord | null, viewerId?: string) {
  if (!game) return null;
  const isActor = Boolean(viewerId && game.activeActorId === viewerId);
  const hideSecret = game.kind === 'charades' && !game.revealed && !isActor;
  return {
    id: game.id,
    kind: game.kind,
    round: game.round,
    prompt:
      game.kind === 'charades' && isActor && game.answerKey
        ? `Act this out: "${game.answerKey}"`
        : game.prompt,
    subPrompt: hideSecret
      ? `Watch ${game.activeActorName || 'the actor'} on camera/mic and type your guess!`
      : game.kind === 'charades' && game.revealed && game.answerKey
        ? `Answer: ${game.answerKey}`
        : game.subPrompt,
    options: game.options,
    optionVotes: game.optionVotes,
    correctIndex: game.revealed ? game.correctIndex : undefined,
    revealed: game.revealed,
    activeActorId: game.activeActorId,
    activeActorName: game.activeActorName,
    scores: game.scores,
    winnerName: game.winnerName,
    roundStartedAt: game.roundStartedAt,
  };
}

export function matchesGuess(guess: string, answerKey: string): boolean {
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const g = normalize(guess);
  const a = normalize(answerKey);
  if (!g || !a) return false;
  if (g === a) return true;
  const aWords = a.split(' ').filter((w) => w.length > 2);
  if (aWords.length >= 2) {
    const matched = aWords.filter((w) => g.includes(w)).length;
    if (matched >= Math.ceil(aWords.length * 0.65)) return true;
  }
  return g.length >= 4 && a.includes(g);
}
