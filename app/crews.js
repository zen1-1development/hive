'use strict';
// Ready-made teams. lead and members are ids from templates.js.
module.exports = [
  { id: 'whole-game', name: 'Whole game', tagline: 'From idea to something you can play', color: 'yellow', icon: 'gamepad', lead: 'game-director',
    members: ['game-designer', 'luau-scripter', 'ui-designer', 'vfx-artist', 'sfx-designer', 'world-builder', 'data-engineer', 'playtester'] },
  { id: 'simulator', name: 'Simulator crew', tagline: 'Collect, upgrade, unlock, repeat', color: 'orange', icon: 'star', lead: 'simulator-lead',
    members: ['economy-designer', 'luau-scripter', 'data-engineer', 'ui-designer', 'model-maker', 'vfx-artist', 'shop-and-offers', 'playtester'] },
  { id: 'combat', name: 'Combat crew', tagline: 'Fair hits that feel good', color: 'red', icon: 'shield', lead: 'combat-lead',
    members: ['luau-scripter', 'animator', 'vfx-artist', 'sfx-designer', 'playtester'] },
  { id: 'look-and-feel', name: 'Look and feel', tagline: 'Every action looks and sounds right', color: 'purple', icon: 'spark', lead: 'feel-director',
    members: ['vfx-artist', 'sfx-designer', 'ui-designer', 'animator'] },
  { id: 'build', name: 'Build crew', tagline: 'Maps, props and light', color: 'green', icon: 'map', lead: 'build-lead',
    members: ['model-maker', 'world-builder', 'lighting-artist', 'speed-tuner'] },
  { id: 'shop', name: 'Shop and offers', tagline: 'Sell fairly, inside the rules', color: 'cyan', icon: 'coin', lead: 'shop-lead',
    members: ['shop-and-offers', 'economy-designer', 'ui-designer', 'data-engineer', 'policy-checker'] },
  { id: 'launch-check', name: 'Launch check', tagline: 'Finds what is wrong before you publish', color: 'pink', icon: 'rocket', lead: 'launch-lead',
    members: ['playtester', 'save-guardian', 'phone-checker', 'speed-tuner', 'policy-checker'] },
];
