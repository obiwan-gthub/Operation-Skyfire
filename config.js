export const DIFFICULTIES = Object.freeze({
  easy: Object.freeze({
    id: "easy", label: "Facile", basePlanes: 3, planesPerWave: 1, maxPlanes: 8,
    maxTanks: 2, speed: 27, speedPerWave: 0.55, maxSpeed: 35,
    fireInterval: 2.5, fireJitter: 1.4, bulletSpeed: 31, bulletDamage: 7,
    aimError: 0.12, lead: 0.35, dodge: 0.25, aggression: 0.45,
    reaction: 0.65, agility: 2.1, waveHeal: 25, scoreMultiplier: 0.8,
    missileCooldown: 0.32, grace: 4,
  }),
  hard: Object.freeze({
    id: "hard", label: "Difficile", basePlanes: 6, planesPerWave: 2, maxPlanes: 14,
    maxTanks: 3, speed: 34, speedPerWave: 0.8, maxSpeed: 45,
    fireInterval: 1.3, fireJitter: 0.8, bulletSpeed: 43, bulletDamage: 10,
    aimError: 0.035, lead: 0.85, dodge: 0.72, aggression: 0.8,
    reaction: 0.28, agility: 3.5, waveHeal: 8, scoreMultiplier: 1.25,
    missileCooldown: 0.28, grace: 2.5,
  }),
  hardcore: Object.freeze({
    id: "hardcore", label: "Hardcore", basePlanes: 26, planesPerWave: 4, maxPlanes: 40,
    maxTanks: 6, speed: 42, speedPerWave: 1, maxSpeed: 56,
    fireInterval: 0.72, fireJitter: 0.48, bulletSpeed: 55, bulletDamage: 13,
    aimError: 0.008, lead: 1.08, dodge: 1, aggression: 1,
    reaction: 0.1, agility: 5.2, waveHeal: 0, scoreMultiplier: 2,
    missileCooldown: 0.22, grace: 1.5,
  }),
});

export const STORAGE_KEY = "gforce-neon-v2";

export function loadPreferences() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    return {
      difficulty: DIFFICULTIES[value.difficulty] ? value.difficulty : "hard",
      muted: Boolean(value.muted),
      best: value.best && typeof value.best === "object" ? value.best : {},
    };
  } catch {
    return { difficulty: "hard", muted: false, best: {} };
  }
}

export function savePreferences(preferences) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // Le jeu reste utilisable si le stockage privé est désactivé.
  }
}
