// Curated role sets grouped by player count (selected cards - 3 center cards).
// Two of the source sets (originally labeled "4 players") actually total 8
// cards, which computes to 5 players under this app's player-count rule, so
// they're grouped under 5 here to stay consistent with what the app displays
// once applied.
export const rolePresets = [
  // 3 players
  { characterIds: ['roever', 'undersaatt', 'dobbeltgjenger', 'alfa_ulv', 'mystisk_ulv', 'heks'] },
  { characterIds: ['roever', 'garver_1', 'dobbeltgjenger', 'alfa_ulv', 'heks', 'droemme_ulv'] },
  { characterIds: ['varulv_1', 'varulv_2', 'roever', 'garver_1', 'dranker', 'dobbeltgjenger'] },

  // 4 players
  { characterIds: ['varulv_1', 'klarsynt', 'jeger', 'mystisk_ulv', 'klarsynt_laerling', 'avsloerer', 'livvakt'] },
  { characterIds: ['alien_1', 'alien_2', 'synthetic_alien', 'cow', 'psychic', 'rascal', 'exposer'] },

  // 5 players
  { characterIds: ['varulv_1', 'varulv_2', 'roever', 'garver_1', 'dobbeltgjenger', 'alfa_ulv', 'heks', 'kurator'] },
  { characterIds: ['alfa_ulv', 'mystisk_ulv', 'droemme_ulv', 'roever', 'heks', 'landsbyidiiot', 'aura_klarsynt', 'forbannet'] },
  { characterIds: ['varulv_1', 'klarsynt', 'soevnloes', 'mystisk_ulv', 'klarsynt_laerling', 'paranormal_etterforsker', 'heks', 'avsloerer'] },
  { characterIds: ['varulv_1', 'roever', 'braakmaker', 'dobbeltgjenger', 'alfa_ulv', 'heks', 'landsbyidiiot', 'kurator'] },
  { characterIds: ['klarsynt', 'braakmaker', 'garver_1', 'soevnloes', 'alfa_ulv', 'mystisk_ulv', 'paranormal_etterforsker', 'heks'] },

  // 6 players
  { characterIds: ['varulv_1', 'varulv_2', 'landsbyboer_1', 'klarsynt', 'roever', 'braakmaker', 'garver_1', 'dranker', 'undersaatt'] },
  { characterIds: ['roever', 'braakmaker', 'garver_1', 'undersaatt', 'dobbeltgjenger', 'mystisk_ulv', 'paranormal_etterforsker', 'heks', 'droemme_ulv'] },
  { characterIds: ['varulv_1', 'varulv_2', 'klarsynt', 'roever', 'braakmaker', 'undersaatt', 'dobbeltgjenger', 'heks', 'avsloerer'] },
  { characterIds: ['varulv_1', 'varulv_2', 'landsbyboer_1', 'landsbyboer_2', 'landsbyboer_3', 'garver_1', 'frimurer_1', 'frimurer_2', 'dobbeltgjenger'] },

  // 7 players
  { characterIds: ['varulv_1', 'varulv_2', 'landsbyboer_1', 'landsbyboer_2', 'klarsynt', 'roever', 'braakmaker', 'garver_1', 'dranker', 'undersaatt'] },
  { characterIds: ['roever', 'garver_1', 'dranker', 'undersaatt', 'alfa_ulv', 'klarsynt_laerling', 'paranormal_etterforsker', 'heks', 'avsloerer', 'droemme_ulv'] },
  // --- Added from published suggestions (base game) ---
  // Nerdist, "Our Favorite Rolesets for One Night Werewolf" (2017)
  // 3 players
  { characterIds: ['varulv_1', 'varulv_2', 'roever', 'klarsynt', 'landsbyboer_1', 'landsbyboer_2'] },
  // 6 players (the article offers Villager OR Tanner as the ninth card)
  { characterIds: ['varulv_1', 'varulv_2', 'undersaatt', 'klarsynt', 'roever', 'braakmaker', 'landsbyboer_1', 'landsbyboer_2', 'landsbyboer_3'] },
  { characterIds: ['varulv_1', 'varulv_2', 'undersaatt', 'klarsynt', 'roever', 'braakmaker', 'landsbyboer_1', 'landsbyboer_2', 'garver_1'] },
  // 9 players, "The Big Nine" (last Villager may be swapped for the Insomniac)
  { characterIds: ['varulv_1', 'varulv_2', 'undersaatt', 'garver_1', 'klarsynt', 'roever', 'braakmaker', 'frimurer_1', 'frimurer_2', 'landsbyboer_1', 'landsbyboer_2', 'landsbyboer_3'] },
  { characterIds: ['varulv_1', 'varulv_2', 'undersaatt', 'garver_1', 'klarsynt', 'roever', 'braakmaker', 'frimurer_1', 'frimurer_2', 'landsbyboer_1', 'landsbyboer_2', 'soevnloes'] },

  // GamersDecide, "[Top 5] One Night Werewolf Best Setups" (all 6 players)
  { characterIds: ['varulv_1', 'varulv_2', 'landsbyboer_1', 'landsbyboer_2', 'roever', 'dranker', 'soevnloes', 'klarsynt', 'jeger'] }, // beginner
  { characterIds: ['varulv_1', 'varulv_2', 'frimurer_1', 'frimurer_2', 'roever', 'dranker', 'soevnloes', 'klarsynt', 'braakmaker'] }, // balanced
  { characterIds: ['varulv_1', 'varulv_2', 'undersaatt', 'garver_1', 'roever', 'dranker', 'soevnloes', 'klarsynt', 'braakmaker'] }, // favours werewolves
  { characterIds: ['varulv_1', 'varulv_2', 'dobbeltgjenger', 'garver_1', 'roever', 'dranker', 'soevnloes', 'klarsynt', 'braakmaker'] },
  { characterIds: ['varulv_1', 'varulv_2', 'undersaatt', 'garver_1', 'roever', 'dranker', 'dobbeltgjenger', 'klarsynt', 'braakmaker'] }, // author's favourite

  // --- One Night Ultimate Alien ---
  // No published per-player-count lists exist; these follow the official
  // rules/wiki guidance: three cards more than players, two Aliens (regular,
  // Groob or Zerb) for the best results, Leader works best at 5+ players,
  // Mortician is too easy below 5, and the Rascal + Doppelganger mix suits
  // small games. Alien-only sets are meant for a first game.
  // 4 players
  { characterIds: ['varulv_1', 'varulv_2', 'dobbeltgjenger', 'rascal', 'klarsynt', 'roever', 'landsbyboer_1'] },
  // 5 players
  { characterIds: ['alien_1', 'alien_2', 'cow', 'psychic', 'oracle', 'exposer', 'mortician', 'rascal'] },
  // 6 players
  { characterIds: ['groob_alien', 'zerb', 'blob', 'psychic', 'mortician', 'oracle', 'exposer', 'cow', 'leader'] },
  // 8 players
  { characterIds: ['alien_1', 'alien_2', 'blob', 'leader', 'psychic', 'mortician', 'oracle', 'rascal', 'cow', 'exposer', 'klarsynt'] },
].map((preset, index) => ({
  id: `preset_${index + 1}`,
  playerCount: preset.characterIds.length - 3,
  characterIds: preset.characterIds,
}));
