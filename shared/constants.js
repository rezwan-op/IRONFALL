// Shared tuning values (server + client).
export const MAX_PLAYERS = 15;
export const TICK_RATE = 30;
export const SNAP_RATE = 20;
export const LOBBY_SECONDS = 45;   // online: time for friends to join
export const END_SECONDS = 12;

export const BTN = { FIRE: 1, JUMP: 2, SPRINT: 4, CROUCH: 8, ADS: 16, RELOAD: 32, USE: 64, HEAL: 128 };

export const WEAPONS = {
  pistol:  { name: 'P-9 Sidearm',  dmg: 22, interval: 0.17, mag: 12, reload: 1.2, spread: 0.014, ads: 0.006, range: 110, auto: false, pellets: 1, recoil: 0.018, ammo: 'light',  pack: 24 },
  smg:     { name: 'VK-45 SMG',    dmg: 17, interval: 0.075, mag: 32, reload: 1.7, spread: 0.032, ads: 0.018, range: 90,  auto: true,  pellets: 1, recoil: 0.011, ammo: 'light',  pack: 48 },
  rifle:   { name: 'AR-7 Rifle',   dmg: 27, interval: 0.11, mag: 30, reload: 2.1, spread: 0.022, ads: 0.006, range: 220, auto: true,  pellets: 1, recoil: 0.015, ammo: 'medium', pack: 45 },
  shotgun: { name: 'Breacher 12',  dmg: 11, interval: 0.85, mag: 6,  reload: 2.5, spread: 0.075, ads: 0.055, range: 45,  auto: false, pellets: 9, recoil: 0.06,  ammo: 'shell',  pack: 12 },
  sniper:  { name: 'Longbow .338', dmg: 85, interval: 1.35, mag: 5,  reload: 2.9, spread: 0.05,  ads: 0.0008, range: 420, auto: false, pellets: 1, recoil: 0.07,  ammo: 'heavy',  pack: 10 },
};
export const WEAPON_IDS = Object.keys(WEAPONS);

export const ZONE_PHASES = [
  { wait: 40, shrink: 30, radius: 110, dps: 2 },
  { wait: 25, shrink: 25, radius: 65,  dps: 4 },
  { wait: 20, shrink: 20, radius: 30,  dps: 7 },
  { wait: 15, shrink: 25, radius: 3,   dps: 12 },
];
export const ZONE_START_RADIUS = 220;
