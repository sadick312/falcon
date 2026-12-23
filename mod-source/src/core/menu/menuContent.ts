import {
    BUILDING_ICON,
    CONSOLE_ICON,
    GEAR_ICON_2,
    GRID_ICON,
    HEALING_ICON,
    MOON_ICON,
    NAME_TAG_ICON,
    PACKAGE_ICON,
    PUNCH_ICON,
    SHAME_HAT_ICON,
    SHIELD_ICON,
    SPEAR_ICON,
    SPIEK_ICON,
    STACKED_ICON,
    SWORD_ICON,
    TOMBSTONE_ICON,
    WALKING_ICON,
    WIFI_ICON,
} from "./menuIcons";
import { IMenuContent } from "./menuTypes";

export const menuContent: IMenuContent = {
    favorites: [],
    combat: [{
        label: "",
        id: "",
        description: `This module offers multiple toggles to customize the combat modules in the script. Click the settings button to adjust sub-settings for each module.`,
        type: "paragraph"
    }, {
        label: "Combat Modules",
        id: "",
        type: "group",
        description: "General purpose combat modules grouped up to clean up the menu interface.",
        icon: SWORD_ICON,
        settings: [{
            label: "Velocity Hits",
            id: "velocityHits",
            description: "Automatically strikes enemies if they will run into spikes.",
            type: "toggle",
            status: true
        }, {
            label: "Knockback Hits",
            id: "attackFactoringKB:hits",
            description: "Automatically strikes enemies factoring knocking potential.",
            type: "toggle",
            status: true
        }, {
            label: "Knockback Instakills",
            id: "attackFactoringKB:insta",
            description: "Automatically instakills enemies factoring knocking potential.",
            type: "toggle",
            settings: [{
                label: "Allow While Trapped",
                id: "attackFactoringKB:insta:allowInTrap",
                type: "toggle",
                status: false
            }],
            status: true
        }, {
            label: "Auto Push Strikes",
            id: "attackInPush",
            description: "Automatically attacks enemies during auto pushing once collision is made with a spike.",
            type: "toggle",
            settings: [{
                label: "Dagger Shame Strike Threshold",
                id: "daggerShameStrikeThres",
                type: "slider",
                min: 2,
                max: 7,
                step: 1,
                status: 4
            }, {
                label: "Dagger Attack Method",
                id: "attackInPush:dagger_method",
                description: `
                Determines what method to use to attack enemies when our primary weapon is daggers.
                Shame Strike method makes the mod wait for enemies to gain a high shameCount before attacking with turret.
                Bullspam method makes the mod do constant brute force attacking.
                Disabled makes the mod do nothing.
                `,
                type: "select",
                options: [{
                    label: "Shame Strike",
                    value: 0
                }, {
                    label: "Bullspam",
                    value: 1
                }, {
                    label: "Disabled",
                    value: 2
                }],
                status: 0
            }, {
                label: "High Damage Attack Method",
                id: "attackInPush:polearm_katana_method",
                description: `
                Determines what method to use to attack enemies when our primary weapon is either polearm or katana.
                Predictive method makes mod try to sync the attacks with enemies' tank gear equip.
                Bullspam method makes the mod do constant brute force bullspamming.
                Disabled makes the mod do nothing.
                `,
                type: "select",
                options: [{
                    label: "Predictive",
                    value: 0
                }, {
                    label: "Bullspam",
                    value: 1
                }, {
                    label: "Disabled",
                    value: 2
                }],
                status: 0
            }, {
                label: "Generic Attack Method",
                id: "attackInPush:generic_method",
                description: `
                Determines what method to use to attack enemies for any other primary weapon.
                Bullspam method makes the mod do constant brute force bullspamming.
                Disabled makes the mod do nothing.
                `,
                type: "select",
                options: [{
                    label: "Bullspam",
                    value: 0
                }, {
                    label: "Disabled",
                    value: 1
                }],
                status: 0
            }, {
                label: "Turret Bullet Assist",
                id: "turretBulletAssistOnAP",
                description: "Uses turret gear to attack pit-spiked enemies if other attack methods are unavailable.",
                type: "toggle",
                status: true
            }],
            status: true
        }, {
            id: "objectBreaker:pit_spike",
            label: "Pit-Spike Breaker",
            description: "Automatically breaks objects near traps to accelerate pit-spiking. If you used Chicken V3, you'll have a more clear idea of what this does. Requires Object Breaker to be enabled for this to work.",
            type: "toggle",
            status: false
        }, {
            label: "Projectile Sync",
            id: "projectileSync",
            description: "Automatically attacks enemies the moment it can onetick with any projectile.",
            type: "toggle",
            status: true
        }, {
            label: "Turret Gear Knockback",
            id: "turretGearKB",
            description: "Automatically uses turret gear's knockback to kill enemies if possible.",
            type: "toggle",
            status: true
        }, {
            label: "Barbarian Knockback",
            id: "barbKnockback",
            description: "Automatically uses barbarian armor if the knockback kills the enemy.",
            type: "toggle",
            status: true
        }]
    }, {
        label: "Spike Oneshots",
        id: "",
        description: "Modules that customize oneshots using spikes",
        icon: SPIEK_ICON,
        type: "group",
        settings: [{
            label: "Shame Grind",
            id: "shameGrind",
            description: "While the enemy is trapped, fakes Apple Insta with bull hits so they eat too fast and gain shame. Lets Apple Insta finish once they're shamed (can't heal) or stop eating right after hits, or after 12 fakes. Needs a great hammer, Apple Insta, Auto Place and Replacements.",
            type: "toggle",
            icon: SHAME_HAT_ICON,
            status: false
        }, {
            label: "Apple Insta",
            id: "appleInsta",
            description: "Automatically breaks enemy traps and spike one shots them. Requires preplacements module to be turned on.",
            icon: SPIEK_ICON,
            type: "toggle",
            settings: [{
                label: "Allow While Trapped",
                id: "appleInstaWhileTrapped",
                description: "Triggers even when trapped.",
                type: "toggle",
                status: true
            }, {
                label: "Allow Low Damage Primaries",
                id: "appleAllowsLowDamagePri",
                description: "Triggers even for daggers, bat, etc.",
                type: "toggle",
                status: true
            }],
            status: true
        }, {
            label: "Spike Tick",
            id: "spikeTick",
            description: "Automatically spike instakills enemies when trap breaks.",
            icon: SPIEK_ICON,
            type: "toggle",
            status: true
        }]
    }, {
        label: "Auto Place",
        id: "autoPlacing",
        status: false,
        description: "Automatically places buildings quickly and efficiently.",
        icon: BUILDING_ICON,
        type: "toggle",
        settings: [{
            label: "Range",
            id: "autoPlaceRange",
            type: "slider",
            min: 100,
            max: 1200,
            status: 400,
            step: 10
        }, {
            label: "Angle Finder Level",
            id: "angleFinderLevel",
            description: "Determines the levels of budget the angle finder has. The higher it is, the more accurate angles become. This toggle also affects defensive modules.",
            type: "slider",
            min: 1,
            max: 10,
            status: 7,
            step: 1
        }, {
            label: "Two Tick Placements",
            description: "Automatic placements occur every two game ticks instead of one. Reduces packet usage, makes placement less 'spammy', but reduces overall placement effectiveness.",
            id: "twoTickPlacements",
            type: "toggle",
            status: false
        }, {
            label: "Preplacements",
            description: "Preemptively places buildings in places where buildings are about to break.",
            id: "preplacer",
            type: "toggle",
            status: true
        }, {
            label: "Replacements",
            description: "Places buildings once it receives a killObject packet from the game server.",
            id: "replacer",
            type: "toggle",
            status: true
        }]
    }, {
        label: "Melee Sync",
        id: "meleeSync",
        description: "Automatically melee syncs with allies on targets with primary weapon. For this to work correctly, the person you want to sync with must choose to sync with you as well. Which means that this toggle will generally NOT work with non-falcon users.",
        icon: SPEAR_ICON,
        type: "toggle",
        settings: [{
            label: "Sync With",
            id: "meleeSyncTarget",
            description: "Select ANY player to sync with via their in-game SID. To sync with no one, set the value to -1.",
            type: "number",
            min: -1,
            max: 50,
            step: 1,
            neverSave: true,
            status: -1
        }],
        status: false
    }, {
        label: "Dynamic One Tick",
        id: "dynamicOneTick",
        description: "Automatically does one ticks whenever possible. This toggle must be turned on for 'Active' oneTick mode to work.",
        icon: SPEAR_ICON,
        settings: [{
            label: "Ignore Hats",
            id: "oneTickIgnoreHats",
            type: "toggle",
            status: false
        }],
        status: true,
        type: "toggle"
    }, {
        label: "Auto Push",
        id: "autoPush",
        description: "Automatically pushes enemies into spikes.",
        icon: WALKING_ICON,
        settings: [{
            label: "Range",
            id: "autoPushRange",
            type: "slider",
            min: 100,
            max: 300,
            status: 250,
            step: 5
        }, {
            label: "Render Pathfinding Line",
            id: "renderAutoPushingPathfindingLine",
            type: "toggle",
            status: true
        }],
        type: "toggle",
        status: true
    }, {
        label: "Speed Near Enemy",
        id: "speedNearEnemy",
        description: "Wears Monkey Tail (+35% speed) near enemies when not attacking; each hit swaps to Shadow Wings in the same tick, so hits do full damage. Off: Shadow Wings whenever an enemy is close.",
        type: "toggle",
        icon: SPIEK_ICON,
        status: true
    }, {
        label: "Anti Bull",
        id: "antiBull",
        description: "Counters bullspamming by using Spike Gear and CX Wings. This toggle completely overrides Shadow Wings.",
        type: "toggle",
        icon: SPIEK_ICON,
        settings: [{
            label: "Force Spike Gear",
            id: "forceAntiBull",
            type: "toggle",
            description: "Force equips Spike Gear in situations where enemies cannot do non-soldier vulnerable counter attacks (e.g. spikeTick).",
            status: true
        }],
        status: false
    }],
    utility: [{
        label: "",
        id: "",
        description: `This module offers multiple toggles to customize the general use modules in the script. Click the settings button to adjust sub-settings for each module.`,
        type: "paragraph"
    }, {
        label: "Farming / Store Utilities",
        id: "",
        description: "Modules that help automate the annoying parts of the store and grinding.",
        icon: `
        <svg viewBox="0 0 512 512" width="21" height="21">
            <path fill="REPLACE_WITH_COLOR" d="M0 0c-9.4-7.5-17.1-13.1-28.3-5.6-.6.4-1.3.8-1.9 1.2-6.8 4.7-13.5 9.6-20 14.6-2.1 1.6-4.2 3.2-6.3 4.7-8.2 6.2-16.2 12.5-24 19.2-2.5 2.2-5 4.4-7.6 6.5-5.6 4.4-10.8 9-15.9 13.8-3.1 2.9-6 5.8-9.2 8.5-4.2 3.6-8.2 7.4-12.1 11.4-1.5 1.5-2.9 2.9-4.4 4.4-2.3 2.4-4.6 4.7-6.9 7.1-2.3 2.3-4.7 4.7-7 7.1-1.1 1.1-1.1 1.1-2.2 2.2-.7.8-1.4 1.5-2.1 2.2s-1.3 1.4-2 2c-1.6 1.8-1.6 1.8-3.4 3-3.8.3-3.8.3-6.2-.9-1.6-.7-3.2-1.5-4.9-2.2-7.6-2.3-15.5-1.5-22.7 1.7-6.6 3.4-10.9 8.4-13.2 15.4-2 8.2-1.6 15.6 2.6 23 1.6 2.4 1.6 2.4 2.4 5-.9 3.8-2.9 6.3-5.4 9.2-1 1.1-1.9 2.2-2.9 3.3-.5.6-1 1.1-1.5 1.7-8.8 10.3-17.3 20.8-25.6 31.4-1.3 1.7-2.6 3.4-4 5.1-6.9 8.6-13.5 17.5-20 26.4-1.8 2.4-3.6 4.9-5.4 7.4-5.7 7.6-11.4 15.3-17 23.1-.5.7-.9 1.4-1.4 2.1-9 12.7-17.7 25.6-26.3 38.5-.5.7-1 1.4-1.4 2.1-3.3 4.9-6.6 9.9-9.9 14.8-.4.7-.8 1.3-1.2 1.9-6.6 9.9-17 21.6-19.5 33.2-.4 5 1.3 8.1 4.5 11.8 3.4 3.1 6 4.3 10.6 4.4 4-.1 6.9-.9 9.7-3.8 2.2-2.7 4.4-5.3 6.7-7.9 3.2-3.4 6.3-6.8 9.2-10.4 3.7-4.6 7.4-9.1 11.4-13.5 2-2.2 4.1-4.5 6.2-6.8 6.6-7.7 13.4-15.2 20.3-22.6 2.6-2.9 5.3-5.8 7.9-8.7 2.9-3.4 5.8-6.6 9-9.7 1.8-1.8 3.6-3.5 5.2-5.5 8.2-9 8.2-9 16.7-17.6 1.3-1.2 2.5-2.5 3.7-3.7 2.6-2.6 5.2-5.2 7.8-7.7 2.6-2.7 5.3-5.4 8-8 11.6-11.7 23.2-23.4 35-34.8.7-.7 1.4-1.3 2.1-2 2.9-2.8 5.3-5.3 9.3-6.6 2.2-.3 2.2-.3 3.8 1.1.4.6.9 1.2 1.4 1.8.7.9.7.9 1.5 1.8 2.4 2.8 4.8 5.6 7.4 8.2 2.7 2.7 5.4 5.2 7.8 8 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 2.4 2.8 4.7 5.5 7.2 8 2.7 2.6 5.3 5.2 7.8 8 3.1 3.6 6.3 7.1 9.8 10.5 2.8 2.8 5.4 5.6 8 8.6 2.4 2.8 4.9 5.4 7.5 7.9 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 2.4 2.8 4.7 5.5 7.2 8 2.6 2.6 5.2 5.1 7.6 7.8 7.8 9.3 16.7 19.9 27.3 26.1 1.1.6 1.1.6 2.2 1.1 6.3 3.3 12.3 4.4 19.4 4.5 11.5-.1 21.3-3.2 29.6-11.5 8.6-9.6 12.7-20.3 12.2-33.2-1.5-16.2-10.5-26-22.4-36.4-2.7-2.4-5.3-4.8-7.8-7.4-2.6-2.6-5.3-5.1-8-7.5-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.8-2.4-5.5-4.9-8-7.5-2.6-2.6-5.3-5.1-8.1-7.5-2-1.7-3.9-3.4-5.7-5.2-2.4-2.4-4.7-4.8-7.2-7-2.7-2.4-5.5-4.7-8.1-7.2-3.2-3.3-6.4-6.6-9.9-9.6-2.1-1.7-4.1-3.5-6-5.4-2.7-2.7-5.2-5.4-8-7.8-2.9-2.5-5.7-5-8.6-7.5-.8-.8-1.6-1.6-2.4-2.4-2.4-2.1-2.4-2.1-4-4.4-.6-2.6-.6-2.6 0-5 1.5-1 3-2 4.5-3.2.5-.4 1.1-.9 1.6-1.3.6-.5 1.3-1.1 1.9-1.6C-59.1 109.6-19.4 81 24.1 60.1c1.2-.5 1.2-.5 2.4-1.1 1.5-.7 2.9-1.4 4.3-2.1 1.3-.5 2.5-1.1 3.8-1.7 4.1-2.6 6.4-5.5 7.7-10.2.1-.8.2-1.5.2-2.2.1-.7.2-1.4.3-2.1-.2-4.4-1.2-7.4-4.3-10.5-1.3-1.1-1.3-1.1-2.6-2.1-1-.8-2-1.5-3-2.3-1.6-1.2-3.3-2.5-4.9-3.8-2.3-1.8-4.6-3.6-6.9-5.4-3-2.4-6-4.7-9-7.1C9.7 7.6 7.4 5.8 5 4 3.4 2.7 1.7 1.3 0 0Z" transform="translate(339.349609375, 26.67626953125)" />
        </svg>
        `,
        type: "group",
        settings: [{
            label: "Auto Grinding",
            id: "autoGrind",
            status: false,
            neverSave: true,
            description: "Helps with leveling up weapons to higher variants.",
            icon: `
            <svg viewBox="0 0 512 512" width="21" height="21">
                <path fill="REPLACE_WITH_COLOR" d="M0 0c-9.4-7.5-17.1-13.1-28.3-5.6-.6.4-1.3.8-1.9 1.2-6.8 4.7-13.5 9.6-20 14.6-2.1 1.6-4.2 3.2-6.3 4.7-8.2 6.2-16.2 12.5-24 19.2-2.5 2.2-5 4.4-7.6 6.5-5.6 4.4-10.8 9-15.9 13.8-3.1 2.9-6 5.8-9.2 8.5-4.2 3.6-8.2 7.4-12.1 11.4-1.5 1.5-2.9 2.9-4.4 4.4-2.3 2.4-4.6 4.7-6.9 7.1-2.3 2.3-4.7 4.7-7 7.1-1.1 1.1-1.1 1.1-2.2 2.2-.7.8-1.4 1.5-2.1 2.2s-1.3 1.4-2 2c-1.6 1.8-1.6 1.8-3.4 3-3.8.3-3.8.3-6.2-.9-1.6-.7-3.2-1.5-4.9-2.2-7.6-2.3-15.5-1.5-22.7 1.7-6.6 3.4-10.9 8.4-13.2 15.4-2 8.2-1.6 15.6 2.6 23 1.6 2.4 1.6 2.4 2.4 5-.9 3.8-2.9 6.3-5.4 9.2-1 1.1-1.9 2.2-2.9 3.3-.5.6-1 1.1-1.5 1.7-8.8 10.3-17.3 20.8-25.6 31.4-1.3 1.7-2.6 3.4-4 5.1-6.9 8.6-13.5 17.5-20 26.4-1.8 2.4-3.6 4.9-5.4 7.4-5.7 7.6-11.4 15.3-17 23.1-.5.7-.9 1.4-1.4 2.1-9 12.7-17.7 25.6-26.3 38.5-.5.7-1 1.4-1.4 2.1-3.3 4.9-6.6 9.9-9.9 14.8-.4.7-.8 1.3-1.2 1.9-6.6 9.9-17 21.6-19.5 33.2-.4 5 1.3 8.1 4.5 11.8 3.4 3.1 6 4.3 10.6 4.4 4-.1 6.9-.9 9.7-3.8 2.2-2.7 4.4-5.3 6.7-7.9 3.2-3.4 6.3-6.8 9.2-10.4 3.7-4.6 7.4-9.1 11.4-13.5 2-2.2 4.1-4.5 6.2-6.8 6.6-7.7 13.4-15.2 20.3-22.6 2.6-2.9 5.3-5.8 7.9-8.7 2.9-3.4 5.8-6.6 9-9.7 1.8-1.8 3.6-3.5 5.2-5.5 8.2-9 8.2-9 16.7-17.6 1.3-1.2 2.5-2.5 3.7-3.7 2.6-2.6 5.2-5.2 7.8-7.7 2.6-2.7 5.3-5.4 8-8 11.6-11.7 23.2-23.4 35-34.8.7-.7 1.4-1.3 2.1-2 2.9-2.8 5.3-5.3 9.3-6.6 2.2-.3 2.2-.3 3.8 1.1.4.6.9 1.2 1.4 1.8.7.9.7.9 1.5 1.8 2.4 2.8 4.8 5.6 7.4 8.2 2.7 2.7 5.4 5.2 7.8 8 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 2.4 2.8 4.7 5.5 7.2 8 2.7 2.6 5.3 5.2 7.8 8 3.1 3.6 6.3 7.1 9.8 10.5 2.8 2.8 5.4 5.6 8 8.6 2.4 2.8 4.9 5.4 7.5 7.9 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 3 3.5 6 6.8 9.3 10 1.9 2 3.9 3.9 5.7 6 2.4 2.8 4.7 5.5 7.2 8 2.6 2.6 5.2 5.1 7.6 7.8 7.8 9.3 16.7 19.9 27.3 26.1 1.1.6 1.1.6 2.2 1.1 6.3 3.3 12.3 4.4 19.4 4.5 11.5-.1 21.3-3.2 29.6-11.5 8.6-9.6 12.7-20.3 12.2-33.2-1.5-16.2-10.5-26-22.4-36.4-2.7-2.4-5.3-4.8-7.8-7.4-2.6-2.6-5.3-5.1-8-7.5-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.1-1.7-4.1-3.5-6-5.4-3.3-3.3-6.5-6.6-10-9.6-2.8-2.4-5.5-4.9-8-7.5-2.6-2.6-5.3-5.1-8.1-7.5-2-1.7-3.9-3.4-5.7-5.2-2.4-2.4-4.7-4.8-7.2-7-2.7-2.4-5.5-4.7-8.1-7.2-3.2-3.3-6.4-6.6-9.9-9.6-2.1-1.7-4.1-3.5-6-5.4-2.7-2.7-5.2-5.4-8-7.8-2.9-2.5-5.7-5-8.6-7.5-.8-.8-1.6-1.6-2.4-2.4-2.4-2.1-2.4-2.1-4-4.4-.6-2.6-.6-2.6 0-5 1.5-1 3-2 4.5-3.2.5-.4 1.1-.9 1.6-1.3.6-.5 1.3-1.1 1.9-1.6C-59.1 109.6-19.4 81 24.1 60.1c1.2-.5 1.2-.5 2.4-1.1 1.5-.7 2.9-1.4 4.3-2.1 1.3-.5 2.5-1.1 3.8-1.7 4.1-2.6 6.4-5.5 7.7-10.2.1-.8.2-1.5.2-2.2.1-.7.2-1.4.3-2.1-.2-4.4-1.2-7.4-4.3-10.5-1.3-1.1-1.3-1.1-2.6-2.1-1-.8-2-1.5-3-2.3-1.6-1.2-3.3-2.5-4.9-3.8-2.3-1.8-4.6-3.6-6.9-5.4-3-2.4-6-4.7-9-7.1C9.7 7.6 7.4 5.8 5 4 3.4 2.7 1.7 1.3 0 0Z" transform="translate(339.349609375, 26.67626953125)" />
            </svg>
            `,
            settings: [{
                label: "Primary Limit",
                id: "grindPrimaryLimit",
                description: "Set the limit of primary grinding.",
                type: "slider",
                min: 0,
                max: 3,
                status: 2
            }, {
                label: "Secondary Limit",
                id: "grindSecondaryLimit",
                description: "Set the limit of secondary grinding.",
                type: "slider",
                min: 0,
                max: 3,
                status: 1
            }],
            type: "toggle"
        }, {
            label: "Auto Buy",
            id: "autoBuy",
            description: "Automatically purchases hats and accessories.",
            icon: `
            <svg viewBox="0 0 512 512" width="21" height="21">
                <path fill="REPLACE_WITH_COLOR" d="M0 0C-4.9 0-9.2 0-13.6 2.3c-4.6 3.1-8.3 6.6-10 12-.4 5.8-1.2 12 2.4 16.9.6.7 1.2 1.4 1.8 2.1C-15.8 37.6-12 40-6.3 40.7c1.2-.1 2.4-.1 3.6-.1 2.1 0 4.2 0 6.3 0 1.5 0 3 0 4.5 0 3.9 0 7.9-.1 11.8-.1 4.1 0 8.1 0 12.2-.1 7.9 0 15.8 0 23.7-.1 1.3 0 1.3 0 2.6 0 0 3 .5 5.5 1.1 8.4.4 1.5.8 3.1 1.1 4.6.2.9.4 1.7.6 2.6 1 4.6 2 9.3 3 13.9.3 1 .5 2 .7 3 .4 2.1.9 4.3 1.3 6.4.8 3.4 1.5 6.9 2.3 10.3 2 9.7 4.1 19.4 6.2 29 2 9.6 4.1 19.1 6.1 28.7.3 1 .3 1 .5 2 4 18.7 8 37.4 12.1 56.1.8 3.6 1.6 7.3 2.3 10.9.3 1.2.6 2.4.8 3.6.5 2.3 1 4.6 1.5 7 1.5 6.7 2.9 13.3 4.4 20 .9 4.2 1.8 8.4 2.7 12.6.5 2 .9 3.9 1.3 5.9 2.1 9.7 6.9 22.3 4.1 32.1-.5.9-1 1.8-1.5 2.7-.8 1.5-.8 1.5-1.5 3-5.2 9.2-12.4 19.7-13.4 30.4-.1 6.1.4 10.1 4.5 14.8 6.1 6.7 11.4 7.4 20.2 7.9.9 0 1.7.1 2.6.1-6.8 2.5-11.9 5.8-17 11-8 8.7-10.6 18.2-10.4 29.9.4 11.1 4.7 19.7 12.8 27.4.9.6 1.7 1.1 2.6 1.7 6.7 4.8 13.2 7.7 21.6 8.2 12.1.1 22.4-2.6 31.4-11.2 10.5-12.2 11.8-22.4 11-38-3.1-9.4-7.5-16.7-15-23-3.8-2-7.4-4-11-6 84.6 0 166.8 0 249 0-2.7 1.4-5.4 2.7-8 4-8.9 6.4-15.3 14-17.9 24.8-2.2 12.2-.6 23.1 6.4 33.5 6.5 7.9 15.2 14.1 25.5 15.7 11 .6 22.4-.1 31.3-7.4 1.4-1.3 1.4-1.3 2.7-2.6 2.3-2.1 4.4-4.2 6.3-6.8 7-10.3 8.1-21.7 6.1-33.9-5.3-12.8-11.9-20.6-24.5-26.5-.7-.3-1.3-.5-1.9-.8.9-.1 1.8-.1 2.7-.2 1.8-.1 1.8-.1 3.5-.2 3.3-.2 6-.3 9-1.5 5.9-3.6 9.8-7.5 11.8-14.1.5-5.3.6-10.2-2.1-14.9-.5-.7-1-1.4-1.5-2-.4-.7-.9-1.4-1.4-2.1-5.4-5.4-11.1-6.5-18.6-6.5-1.1 0-2.2 0-3.3 0-3.7 0-7.5 0-11.3 0-3.4 0-6.9 0-10.4 0-6 0-12 0-18 .1-8.8 0-17.6 0-26.4 0-14.2 0-28.4 0-42.6.1-13.9 0-27.8.1-41.6.1-.9 0-1.8 0-2.6 0-4.3 0-8.6 0-12.9 0-35.8 0-71.7.1-107.5.2-.6 0-1.2 0-1.8 0 4.1-8.2 8.1-15.8 6.5-25.1-.3-2-.7-4-1-6.1-.2-1-.4-2.1-.6-3.1-.3-1.9-.6-3.8-.9-5.7 39.3-4.6 78.6-9.1 117.9-13.7 4.7-.6 9.4-1.1 14.2-1.7 1.4-.1 1.4-.1 2.8-.3 15.3-1.8 30.7-3.6 46-5.4 15.7-1.8 31.5-3.6 47.3-5.5 9.7-1.1 19.4-2.2 29.1-3.3 6.8-.8 13.5-1.6 20.2-2.4 3.9-.4 7.8-.9 11.6-1.3 3.6-.5 7.2-.9 10.8-1.3 1.4-.2 2.7-.3 4-.5 10-1.1 21.5-1 29.1-8.6 4.6-6.7 4.6-6.7 4.5-22 0-1.7 0-3.3 0-4.9 0-4.4 0-8.8 0-13.3 0-4.7 0-9.4 0-14.1 0-7.8 0-15.7 0-23.6-.1-9.1-.1-18.3-.1-27.5 0-8.9 0-17.7 0-26.6 0-3.8 0-7.6 0-11.3 0-4.5 0-9.1 0-13.6 0-1.6 0-3.3 0-4.9 0-2.4 0-4.7 0-7 0-1 0-1 0-2.1 0-6.7-1.3-11-6.1-15.8-7.5-5.7-15.1-5.7-24.2-5.7-1.5 0-3 0-4.5 0-4.1 0-8.2 0-12.3 0-4.6 0-9.1.1-13.6.1-7.8-.1-15.6 0-23.4 0-11.4 0-22.8 0-34.1 0-18.5 0-36.9 0-55.4.1-18 0-36 0-53.9 0-1.2 0-2.3 0-3.4 0-5.6 0-11.2 0-16.7 0-46.5.1-93 .1-139.4.2-.8 0-1.6 0-2.4 0-.1-.6-.1-1.2-.2-1.8-.1-.8-.2-1.6-.3-2.4-1-10.1-2.8-20.6-8.6-29C85.5 1.7 80.2-.2 73.8-.2c-.8 0-1.6 0-2.4 0-2.7 0-5.5 0-8.2 0-1.9 0-3.9 0-5.8 0-4.1 0-8.2 0-12.2.1-5.3 0-10.6 0-15.8 0-4.2 0-8.3 0-12.4 0-2 0-4 0-5.9.1C8.2 0 5.4 0 2.6 0 1.3 0 1.3 0 0 0Z" transform="translate(23.610595703125, 38.70947265625)" />
            </svg>
            `,
            type: "toggle",
            status: true
        }, {
            label: "Auto Upgrade",
            id: "autoUpgrade",
            description: "Automatically upgrades weapons and items.",
            icon: `
            <svg viewBox="0 0 512 512" width="21" height="21">
                <path fill="REPLACE_WITH_COLOR" d="M0 0C-4.9 0-9.2 0-13.6 2.3c-4.6 3.1-8.3 6.6-10 12-.4 5.8-1.2 12 2.4 16.9.6.7 1.2 1.4 1.8 2.1C-15.8 37.6-12 40-6.3 40.7c1.2-.1 2.4-.1 3.6-.1 2.1 0 4.2 0 6.3 0 1.5 0 3 0 4.5 0 3.9 0 7.9-.1 11.8-.1 4.1 0 8.1 0 12.2-.1 7.9 0 15.8 0 23.7-.1 1.3 0 1.3 0 2.6 0 0 3 .5 5.5 1.1 8.4.4 1.5.8 3.1 1.1 4.6.2.9.4 1.7.6 2.6 1 4.6 2 9.3 3 13.9.3 1 .5 2 .7 3 .4 2.1.9 4.3 1.3 6.4.8 3.4 1.5 6.9 2.3 10.3 2 9.7 4.1 19.4 6.2 29 2 9.6 4.1 19.1 6.1 28.7.3 1 .3 1 .5 2 4 18.7 8 37.4 12.1 56.1.8 3.6 1.6 7.3 2.3 10.9.3 1.2.6 2.4.8 3.6.5 2.3 1 4.6 1.5 7 1.5 6.7 2.9 13.3 4.4 20 .9 4.2 1.8 8.4 2.7 12.6.5 2 .9 3.9 1.3 5.9 2.1 9.7 6.9 22.3 4.1 32.1-.5.9-1 1.8-1.5 2.7-.8 1.5-.8 1.5-1.5 3-5.2 9.2-12.4 19.7-13.4 30.4-.1 6.1.4 10.1 4.5 14.8 6.1 6.7 11.4 7.4 20.2 7.9.9 0 1.7.1 2.6.1-6.8 2.5-11.9 5.8-17 11-8 8.7-10.6 18.2-10.4 29.9.4 11.1 4.7 19.7 12.8 27.4.9.6 1.7 1.1 2.6 1.7 6.7 4.8 13.2 7.7 21.6 8.2 12.1.1 22.4-2.6 31.4-11.2 10.5-12.2 11.8-22.4 11-38-3.1-9.4-7.5-16.7-15-23-3.8-2-7.4-4-11-6 84.6 0 166.8 0 249 0-2.7 1.4-5.4 2.7-8 4-8.9 6.4-15.3 14-17.9 24.8-2.2 12.2-.6 23.1 6.4 33.5 6.5 7.9 15.2 14.1 25.5 15.7 11 .6 22.4-.1 31.3-7.4 1.4-1.3 1.4-1.3 2.7-2.6 2.3-2.1 4.4-4.2 6.3-6.8 7-10.3 8.1-21.7 6.1-33.9-5.3-12.8-11.9-20.6-24.5-26.5-.7-.3-1.3-.5-1.9-.8.9-.1 1.8-.1 2.7-.2 1.8-.1 1.8-.1 3.5-.2 3.3-.2 6-.3 9-1.5 5.9-3.6 9.8-7.5 11.8-14.1.5-5.3.6-10.2-2.1-14.9-.5-.7-1-1.4-1.5-2-.4-.7-.9-1.4-1.4-2.1-5.4-5.4-11.1-6.5-18.6-6.5-1.1 0-2.2 0-3.3 0-3.7 0-7.5 0-11.3 0-3.4 0-6.9 0-10.4 0-6 0-12 0-18 .1-8.8 0-17.6 0-26.4 0-14.2 0-28.4 0-42.6.1-13.9 0-27.8.1-41.6.1-.9 0-1.8 0-2.6 0-4.3 0-8.6 0-12.9 0-35.8 0-71.7.1-107.5.2-.6 0-1.2 0-1.8 0 4.1-8.2 8.1-15.8 6.5-25.1-.3-2-.7-4-1-6.1-.2-1-.4-2.1-.6-3.1-.3-1.9-.6-3.8-.9-5.7 39.3-4.6 78.6-9.1 117.9-13.7 4.7-.6 9.4-1.1 14.2-1.7 1.4-.1 1.4-.1 2.8-.3 15.3-1.8 30.7-3.6 46-5.4 15.7-1.8 31.5-3.6 47.3-5.5 9.7-1.1 19.4-2.2 29.1-3.3 6.8-.8 13.5-1.6 20.2-2.4 3.9-.4 7.8-.9 11.6-1.3 3.6-.5 7.2-.9 10.8-1.3 1.4-.2 2.7-.3 4-.5 10-1.1 21.5-1 29.1-8.6 4.6-6.7 4.6-6.7 4.5-22 0-1.7 0-3.3 0-4.9 0-4.4 0-8.8 0-13.3 0-4.7 0-9.4 0-14.1 0-7.8 0-15.7 0-23.6-.1-9.1-.1-18.3-.1-27.5 0-8.9 0-17.7 0-26.6 0-3.8 0-7.6 0-11.3 0-4.5 0-9.1 0-13.6 0-1.6 0-3.3 0-4.9 0-2.4 0-4.7 0-7 0-1 0-1 0-2.1 0-6.7-1.3-11-6.1-15.8-7.5-5.7-15.1-5.7-24.2-5.7-1.5 0-3 0-4.5 0-4.1 0-8.2 0-12.3 0-4.6 0-9.1.1-13.6.1-7.8-.1-15.6 0-23.4 0-11.4 0-22.8 0-34.1 0-18.5 0-36.9 0-55.4.1-18 0-36 0-53.9 0-1.2 0-2.3 0-3.4 0-5.6 0-11.2 0-16.7 0-46.5.1-93 .1-139.4.2-.8 0-1.6 0-2.4 0-.1-.6-.1-1.2-.2-1.8-.1-.8-.2-1.6-.3-2.4-1-10.1-2.8-20.6-8.6-29C85.5 1.7 80.2-.2 73.8-.2c-.8 0-1.6 0-2.4 0-2.7 0-5.5 0-8.2 0-1.9 0-3.9 0-5.8 0-4.1 0-8.2 0-12.2.1-5.3 0-10.6 0-15.8 0-4.2 0-8.3 0-12.4 0-2 0-4 0-5.9.1C8.2 0 5.4 0 2.6 0 1.3 0 1.3 0 0 0Z" transform="translate(23.610595703125, 38.70947265625)" />
            </svg>
            `,
            status: true,
            settings: [{
                label: "7th Slot",
                id: "7thSlot",
                type: "select",
                description: "Set what the Auto Upgrader picks for the 7th slot.",
                options: [{
                    label: "Teleport",
                    value: 38
                }, {
                    label: "Turret",
                    value: 33
                }, {
                    label: "Healing Pad",
                    value: 35
                }, {
                    label: "Blocker",
                    value: 37
                }, {
                    label: "Platform",
                    value: 34
                }],
                status: 38
            }],
            type: "toggle"
        }]
    }, {
        label: "Packet Management",
        description: "Customize modules to modify the client's method for managing packet usage.",
        id: "",
        icon: PACKAGE_ICON,
        type: "group",
        settings: [{
            label: "Packet Budget Strictness",
            id: "packetBudgetStrictness",
            description: "Sets how many ticks ahead the budget tracker reserves packets.",
            type: "slider",
            icon: WIFI_ICON,
            min: 2,
            max: 4,
            step: 1,
            status: 2
        }, {
            label: "Packet Budget Limit",
            id: "packetBudgetLimit",
            description: "Maximum packets per second. Lower it if your ping spikes in fights (the server may slow down clients that send too much).",
            type: "slider",
            icon: PACKAGE_ICON,
            min: 40,
            max: 110,
            step: 5,
            status: 80
        }, {
            label: "Artificial Ping",
            id: "artificialPing",
            description: "Artificially increases ping. This toggle does actually make your ping worse. Unlike with other toggles, this toggle will not be automatically saved.",
            icon: WIFI_ICON,
            type: "toggle",
            neverSave: true,
            settings: [{
                label: "Artificial Amount",
                id: "artificialPingAmt",
                type: "slider",
                min: 10,
                step: 5,
                max: 80,
                status: 35
            }],
            status: false
        }]
    }, {
        label: "Auto Break",
        id: "autoBreak",
        description: "Automatically breaks buildings while trapped.",
        icon: `
        <svg viewBox="0 0 360 360" width="29" height="29">
            <path fill="REPLACE_WITH_COLOR" d="M0 0C-12.5-8.7-30.4 1.8-39.4 11c-2.5 2.8-4.6 4.8-8.1 6.3-2-1.9-3.6-3.7-6-5-3 .2-4.7.7-7.1 2.5-.7.7-1.3 1.4-2 2.1-.8.8-1.6 1.5-2.4 2.3s-1.6 1.7-2.5 2.5c-1.7 1.7-3.5 3.5-5.2 5.2-2.8 2.8-5.5 5.6-8.3 8.3-1.8 1.8-3.6 3.6-5.4 5.4-.9.9-1.8 1.7-2.6 2.6-.9.8-1.7 1.7-2.5 2.5-.8.8-1.6 1.6-2.4 2.3-2.5 2.6-3.5 3.9-4.4 7.4-.2 2.9-.2 2.9 1.2 5 1.7 1.8 1.7 1.8 2.4 3.8.5 2.2.5 2.2-1.2 3.9-1.5 1.3-2.9 2.6-4.3 3.9-8.2 8.2-13.4 18.1-13.7 29.8.1 5 1.1 7.2 4.7 10.8 1.8 1.8 3.5 3.5 5.3 5.2 1.9 1.9 3.8 3.9 5.6 5.8 1.1 1 2.1 2 3.1 3.1 3 3 6 6 9 8.9.9.9 1.8 1.8 2.7 2.7 3.6 3.5 6.3 6.6 11.2 7.7 1 0 1.9-.1 2.9-.2 10-.6 17.9-4 25.7-10.2.5-.4 1.1-.9 1.6-1.3 2.7-2.2 5.2-4.3 7-7.3.2-.6.4-1.2.6-1.7 1 .3 2 .6 3 1 2.3 2.1 2.3 2.1 5 4 3.4-.2 5.5-.6 8.2-2.6.7-.7 1.4-1.4 2.1-2 1.2-1.2 1.2-1.2 2.3-2.4.9-.8 1.7-1.6 2.5-2.5 1.8-1.7 3.5-3.5 5.3-5.2 2.7-2.8 5.4-5.6 8.2-8.3 1.8-1.8 3.6-3.6 5.4-5.4.9-.9 1.8-1.8 2.6-2.6.9-.9 1.7-1.7 2.5-2.5 1.2-1.2 1.2-1.2 2.3-2.4 2.3-2.3 3.5-3.7 4.4-6.8.2-2.3.2-2.3-.8-4-1.4-1.4-2.7-2.8-4-4.3.8-3.1.8-3.1 3.1-5.2 9.1-8.5 16-17.8 17.2-30.5.1-5.5-.2-9-3.9-13.2-.7-.7-1.4-1.3-2-1.9-2.1-2.1-4.2-4-6.4-5.9-2.8-2.5-5.6-4.9-8.1-7.7C9.8 9.7 5.2 4.6 0 0Z" transform="translate(158.48046875, 47.72265625)" />
            <path fill="REPLACE_WITH_COLOR" d="M0 0C-2.8 0-2.8 0-6.6 3.7c-.5.6-1.1 1.1-1.6 1.7-1.2 1.2-2.3 2.3-3.5 3.5-1.8 1.9-3.6 3.7-5.5 5.5-1.2 1.2-2.4 2.4-3.6 3.6-.6.6-1.1 1.2-1.7 1.7-2.8 2.8-5.3 5.1-6.6 8.9 0 2.3 0 2.3 1.6 4.7 1.2 1.3 1.2 1.3 2.4 2.5 1.2 1.3 1.2 1.3 2.3 2.6 3.8 4.1 7.6 8.2 11.2 12.4 3.3 3.8 6.7 7.6 10.1 11.4C-.3 63.7-.3 63.7.8 65c4.8 5.4 9.7 10.8 14.6 16.1 2.4 2.6 4.8 5.2 7.1 7.9 3.3 3.8 6.7 7.5 10.1 11.2 5.8 6.2 11.5 12.4 16.9 18.9 3 3.5 5.9 6.9 9 10.3 2 2.2 4 4.4 5.9 6.6 3.4 3.9 6.8 7.7 10.2 11.5 2.3 2.6 4.7 5.1 6.9 7.8 3.5 4.1 7.2 9.1 12.1 11.7 2.6-.3 3.9-.9 6-2.6.7-.7 1.4-1.4 2.1-2 1.2-1.2 1.2-1.2 2.4-2.3.9-.9 1.7-1.7 2.5-2.5 1.8-1.7 3.5-3.5 5.3-5.3 2.8-2.8 5.5-5.6 8.3-8.3 1.8-1.8 3.6-3.6 5.5-5.4.9-.9 1.7-1.7 2.6-2.6.9-.8 1.7-1.7 2.5-2.5 1.2-1.2 1.2-1.2 2.3-2.4 2.1-2.1 2.1-2.1 3.5-4.1.3-2.9.5-4.3-1.3-6.6-.6-.5-1.2-.9-1.7-1.4-.8-.7-.8-.7-1.7-1.5-3-2.6-6.1-5.3-9-8-4.1-3.7-8.2-7.5-12.4-11.1-2.1-1.9-4.3-3.7-6.4-5.6-3.8-3.5-7.7-6.9-11.6-10.3-3-2.6-6-5.3-9-8-2.3-2.1-4.7-4.2-7-6.3-6.5-5.9-13.1-11.9-19.7-18-6.9-6.3-13.8-12.7-20.9-18.9-3.1-2.7-6.2-5.4-9.2-8.2-5.5-5.2-11-10.3-16.7-15.3-.6-.5-1.2-1-1.8-1.6C5.6 3.9 3.1 1.7 0 0Z" transform="translate(178.192626953125, 149.02001953125)" />
        </svg>
        `,
        type: "toggle",
        settings: [{
            label: "Fast Trap Break",
            id: "fastTrapBreak",
            type: "toggle",
            description: "Gets you out sooner when an enemy keeps you in Soldier Helmet. Hits at once when waiting for Tank Gear gains nothing, and breaks the trap with one Tank Gear hit once it is weak enough. Risk: on that one hit you have no Soldier Helmet.",
            status: false
        }],
        status: true
    }, {
        id: "autoRespawn",
        status: false,
        label: "Auto Respawn",
        icon: TOMBSTONE_ICON,
        description: "Automatically respawns when you die.",
        type: "toggle"
    }, {
        label: "Kill Chat",
        id: "killChat",
        description: "Automatically chats something whenever your killCount increases.",
        type: "toggle",
        icon: CONSOLE_ICON,
        status: false
    }, {
        label: "Auto Play",
        id: "autoPlay",
        description: "Auto play? Might as well, the whole client basically does everything for you. Now let's automate movement too! Requires you to enable all the other modules for this to be good.",
        icon: `
        <svg width="25" height="25" viewBox="0 0 100 100">
            <polygon fill="REPLACE_WITH_COLOR" points="50,5 90,27.5 90,72.5 50,95 10,72.5 10,27.5" />
        </svg>
        `,
        type: "toggle",
        settings: [{
            label: "Follow",
            id: "followTo",
            description: "Follow ANY player with via their in-game SID. To follow with no one, set the value to -1.",
            type: "number",
            min: -1,
            max: 500,
            step: 1,
            neverSave: true,
            status: -1
        }],
        status: false
    }],
    defense: [{
        label: "",
        id: "",
        description: `This module offers multiple toggles to customize the defensive modules in the script. Click the settings button to adjust sub-settings for each module.`,
        type: "paragraph"
    }, {
        label: "Defense System",
        description: "Manage the mod's main defensive system.",
        id: "",
        type: "group",
        icon: SHIELD_ICON,
        settings: [{
            label: "Pattern Recognition",
            id: "usePatternRec",
            description: "Adapts defensive calculations based on common enemy attack patterns.",
            icon: CONSOLE_ICON,
            type: "toggle",
            status: true
        }, {
            label: "Auto Healing",
            id: "autoHeal",
            description: "Responds to dangers by auto healing.",
            icon: HEALING_ICON,
            type: "toggle",
            status: true
        }, {
            label: "Hat Switching",
            id: "defensiveHatSwitching",
            description: "Allows the action of hat switching to mitigate potential damages.",
            icon: SHIELD_ICON,
            type: "toggle",
            status: true
        }, {
            label: "Blood Wings Optimizations",
            id: "bloodWingsOptimizations",
            description: "Anti shame grind: when your shame is 4 or more and an enemy is close, wears Blood Wings so you heal by hitting (20% of damage dealt) instead of raising shame by eating.",
            type: "toggle",
            icon: `
            <svg width="35px" height="35px" viewBox="0 0 122.88 57.38">
                <g>
                    <path fill="REPLACE_WITH_COLOR" d="M52.2 57.4C43.9 43 22.9 55.2 17.8 38.2c5.3 1.5 9.4 1.5 12.9.3C14.3 36.2 6.9 30.4 6.5 21c5.3 3.4 10.1 4.8 14.6 4.6C6.6 19.3-2.3 7.4.5 0 9.1 6.8 14.2 10.1 18.6 12c8.6 3.9 17.5 5.2 26.1 10.5 8.2 5 13.7 12 13.3 21.3-.2 4.5-2 9-5.8 13.6Zm18.5 0C79 43 100 55.2 105 38.2c-5.3 1.5-9.4 1.5-12.9.3 16.4-2.3 23.8-8.1 24.2-17.5-5.3 3.4-10.1 4.8-14.6 4.6 14.5-6.3 23.4-18.2 20.6-25.6-8.5 6.8-13.7 10-18 12-8.6 3.9-17.5 5.2-26.1 10.5-8.2 5-13.7 12-13.3 21.3.2 4.5 2 9 5.8 13.6Z"/>
                </g>
            </svg>
            `,
            status: true
        }]
    }, {
        label: "Safe Walk",
        id: "safeWalk",
        description: "Prevents walking into dangerous or annoying buildings.",
        icon: SPIEK_ICON,
        type: "toggle",
        settings: [{
            id: "safeWalkIgnoreMyTps",
            label: "Ignore My Teleports",
            description: "Safe walk doesn't stop you from walking into your own teleports.",
            type: "toggle",
            status: true
        }, {
            id: "safeWalkIgnoreAllyBoostPads",
            label: "Ignore Allied Boost Pads",
            description: "Safe walk doesn't stop you from walking into boost pads placed by allies.",
            type: "toggle",
            status: true
        }],
        status: true
    }, {
        label: "Always Pick Best Weapon",
        id: "selectBestWeapon",
        description: "Automatically selects the best weapon for every scenario.",
        icon: `
        <svg width="19" height="19" viewBox="0 0 300 300">
            <g transform="translate(0, 300) scale(0.1, -0.1)" fill="REPLACE_WITH_COLOR">
                <path d="M1282 2985c61 9 145 13 243 10 235-6 409-48 624-151l114-54 103 100c86 83 108 100 134 100 38 0 66-14 80-40 5-10 39-222 75-471 70-492 70-487 13-518-25-14-48-13-265 18-395 55-681 99-692 106-22 13-43 67-36 93 4 15 49 70 102 123l95 97-78 25c-121 38-219 50-352 44-237-11-433-94-606-257-159-150-252-318-292-528-8-40-14-97-14-125 0-84-16-126-53-142-28-12-54-10-197 11-232 33-230 33-256 61-29 31-30 70-9 223 49 341 182 608 424 851 240 239 504 372 843 424Z" />
                <path d="M2509 1562c17 16 37 28 44 28 6 0 99-13 206-29 186-27 195-29 219-56 23-28 24-33 18-120-19-258-109-516-256-736-82-122-265-306-385-386C1893-46 1328-83 836 162l-99 49L636 111C580 56 523 8 509 5c-36-9-83 17-97 52-6 15-39 229-73 474-61 433-62 447-45 473 9 15 28 31 40 36 16 6 163-11 472-56 247-35 453-64 457-64 23 0 57-51 57-86 0-33-10-47-96-134l-96-98 64-21c308-102 648-48 897 144 31 23 85 73 121 111 158 168 239 352 260 594 8 99 10 106 39 132Z" />
            </g>
        </svg>
        `,
        type: "toggle",
        status: true
    }, {
        label: "Auto Object Breaker",
        id: "walkBreaker",
        description: "Automatically breaks spikes, traps, and teleports.",
        icon: `
        <svg viewBox="0 0 360 360" width="29" height="29">
            <path fill="REPLACE_WITH_COLOR" d="M0 0C-12.5-8.7-30.4 1.8-39.4 11c-2.5 2.8-4.6 4.8-8.1 6.3-2-1.9-3.6-3.7-6-5-3 .2-4.7.7-7.1 2.5-.7.7-1.3 1.4-2 2.1-.8.8-1.6 1.5-2.4 2.3s-1.6 1.7-2.5 2.5c-1.7 1.7-3.5 3.5-5.2 5.2-2.8 2.8-5.5 5.6-8.3 8.3-1.8 1.8-3.6 3.6-5.4 5.4-.9.9-1.8 1.7-2.6 2.6-.9.8-1.7 1.7-2.5 2.5-.8.8-1.6 1.6-2.4 2.3-2.5 2.6-3.5 3.9-4.4 7.4-.2 2.9-.2 2.9 1.2 5 1.7 1.8 1.7 1.8 2.4 3.8.5 2.2.5 2.2-1.2 3.9-1.5 1.3-2.9 2.6-4.3 3.9-8.2 8.2-13.4 18.1-13.7 29.8.1 5 1.1 7.2 4.7 10.8 1.8 1.8 3.5 3.5 5.3 5.2 1.9 1.9 3.8 3.9 5.6 5.8 1.1 1 2.1 2 3.1 3.1 3 3 6 6 9 8.9.9.9 1.8 1.8 2.7 2.7 3.6 3.5 6.3 6.6 11.2 7.7 1 0 1.9-.1 2.9-.2 10-.6 17.9-4 25.7-10.2.5-.4 1.1-.9 1.6-1.3 2.7-2.2 5.2-4.3 7-7.3.2-.6.4-1.2.6-1.7 1 .3 2 .6 3 1 2.3 2.1 2.3 2.1 5 4 3.4-.2 5.5-.6 8.2-2.6.7-.7 1.4-1.4 2.1-2 1.2-1.2 1.2-1.2 2.3-2.4.9-.8 1.7-1.6 2.5-2.5 1.8-1.7 3.5-3.5 5.3-5.2 2.7-2.8 5.4-5.6 8.2-8.3 1.8-1.8 3.6-3.6 5.4-5.4.9-.9 1.8-1.8 2.6-2.6.9-.9 1.7-1.7 2.5-2.5 1.2-1.2 1.2-1.2 2.3-2.4 2.3-2.3 3.5-3.7 4.4-6.8.2-2.3.2-2.3-.8-4-1.4-1.4-2.7-2.8-4-4.3.8-3.1.8-3.1 3.1-5.2 9.1-8.5 16-17.8 17.2-30.5.1-5.5-.2-9-3.9-13.2-.7-.7-1.4-1.3-2-1.9-2.1-2.1-4.2-4-6.4-5.9-2.8-2.5-5.6-4.9-8.1-7.7C9.8 9.7 5.2 4.6 0 0Z" transform="translate(158.48046875, 47.72265625)" />
            <path fill="REPLACE_WITH_COLOR" d="M0 0C-2.8 0-2.8 0-6.6 3.7c-.5.6-1.1 1.1-1.6 1.7-1.2 1.2-2.3 2.3-3.5 3.5-1.8 1.9-3.6 3.7-5.5 5.5-1.2 1.2-2.4 2.4-3.6 3.6-.6.6-1.1 1.2-1.7 1.7-2.8 2.8-5.3 5.1-6.6 8.9 0 2.3 0 2.3 1.6 4.7 1.2 1.3 1.2 1.3 2.4 2.5 1.2 1.3 1.2 1.3 2.3 2.6 3.8 4.1 7.6 8.2 11.2 12.4 3.3 3.8 6.7 7.6 10.1 11.4C-.3 63.7-.3 63.7.8 65c4.8 5.4 9.7 10.8 14.6 16.1 2.4 2.6 4.8 5.2 7.1 7.9 3.3 3.8 6.7 7.5 10.1 11.2 5.8 6.2 11.5 12.4 16.9 18.9 3 3.5 5.9 6.9 9 10.3 2 2.2 4 4.4 5.9 6.6 3.4 3.9 6.8 7.7 10.2 11.5 2.3 2.6 4.7 5.1 6.9 7.8 3.5 4.1 7.2 9.1 12.1 11.7 2.6-.3 3.9-.9 6-2.6.7-.7 1.4-1.4 2.1-2 1.2-1.2 1.2-1.2 2.4-2.3.9-.9 1.7-1.7 2.5-2.5 1.8-1.7 3.5-3.5 5.3-5.3 2.8-2.8 5.5-5.6 8.3-8.3 1.8-1.8 3.6-3.6 5.5-5.4.9-.9 1.7-1.7 2.6-2.6.9-.8 1.7-1.7 2.5-2.5 1.2-1.2 1.2-1.2 2.3-2.4 2.1-2.1 2.1-2.1 3.5-4.1.3-2.9.5-4.3-1.3-6.6-.6-.5-1.2-.9-1.7-1.4-.8-.7-.8-.7-1.7-1.5-3-2.6-6.1-5.3-9-8-4.1-3.7-8.2-7.5-12.4-11.1-2.1-1.9-4.3-3.7-6.4-5.6-3.8-3.5-7.7-6.9-11.6-10.3-3-2.6-6-5.3-9-8-2.3-2.1-4.7-4.2-7-6.3-6.5-5.9-13.1-11.9-19.7-18-6.9-6.3-13.8-12.7-20.9-18.9-3.1-2.7-6.2-5.4-9.2-8.2-5.5-5.2-11-10.3-16.7-15.3-.6-.5-1.2-1-1.8-1.6C5.6 3.9 3.1 1.7 0 0Z" transform="translate(178.192626953125, 149.02001953125)" />
        </svg>
        `,
        type: "toggle",
        status: true
    }, {
        label: "Defensive Knockbacks",
        id: "defensiveKB",
        description: "Uses highly 'advanced' complex spatial trigonometry to determine perfect knockback vectors to knock enemies away for defensive purposes.",
        type: "toggle",
        icon: PUNCH_ICON,
        settings: [{
            label: "Require Turret Bullet",
            id: "defKBRequireTurret",
            type: "toggle",
            description: "Only executes defensive knockbacks only when primary AND turret is fully reloaded.",
            status: true
        }],
        status: true
    }],
    visual: [{
        label: "",
        id: "",
        description: `This module offers multiple toggles to customize the appearance of the script. Click the settings button to adjust sub-settings for each module.`,
        type: "paragraph"
    }, {
        label: "Building Visuals",
        id: "",
        icon: BUILDING_ICON,
        description: "Modules that customizes visuals relating to buildings.",
        type: "group",
        settings: [{
            label: "Building Health Bars",
            id: "buildingHealthBar",
            description: "Draws health bars on buildings.",
            icon: `
            <svg viewBox="0 0 200 200" width="27" height="27">
                <g fill="REPLACE_WITH_COLOR" transform="translate(0, 200) scale(0.1, -0.1)" stroke="none">
                    <path d="M276 1285c-56-20-113-80-137-145-17-46-20-72-17-160 3-95 6-110 34-160 18-32 49-68 73-85l43-30 706-3c500-2 718 0 745 8 55 16 120 85 142 149 13 41 16 76 13 159-4 117-20 161-74 216-65 64-19 61-789 63-579 2-707 0-739-12zm112-141c21-14 22-22 22-141 0-143-8-163-67-163-62 0-73 24-73 155 0 110 1 117 25 140 28 29 61 32 93 9zm190 0c21-14 22-22 22-141 0-104-3-130-17-145-20-22-71-24-101-2-21 14-22 22-22 138 0 123 6 147 40 159 28 10 55 7 78-9zm199-11c9-11 13-57 13-139 0-116-1-124-22-138-29-21-77-20-100 1-16 14-18 33-18 144 0 121 1 129 23 144 27 20 86 13 104-12zm178 2c24-23 25-30 25-140 0-130-11-155-72-155-60 0-68 18-68 161 0 121 1 129 22 143 32 23 65 20 93-9zm183 9c21-14 22-22 22-149 0-123-2-135-19-145-25-13-67-13-92 0-17 10-19 22-19 145 0 127 1 135 22 149 12 9 32 16 43 16s31-7 43-16zm190 0c21-14 22-22 22-141 0-104-3-130-17-145-22-24-77-24-103 2-18 18-20 33-20 139 0 117 1 120 26 140 32 25 61 27 92 5z"/>
                </g>
            </svg>
            `,
            settings: [{
                label: "Always Show",
                type: "toggle",
                id: "buildingHealthAlwaysShow",
                status: false,
                description: "Render health bars regardless if the object has taken damage or not."
            }],
            type: "toggle",
            status: true
        }, {
            label: "Draw Building Overlay",
            id: "buildingOverlay",
            description: "Draws indicators that tell if a building is friendly or not.",
            icon: `
            <svg viewBox="0 0 500 500" width="29" height="29">
                <path fill="REPLACE_WITH_COLOR" d="M0 0C-9.5-4.7-17.7-5.4-27.3-1.2-29.2-.4-31.1.4-33 1.2-39.5 3.8-45.7 6.8-52 10c-4.7 2.4-9.3 4.8-14.1 7.1-.6.3-1.3.6-1.9.9-9.7 4.8-18.3 5.7-29 5.9-1.3 0-2.7 0-4 .1-1 1-1 1-1.8 3.5-2.6 8.7-5.4 17.3-8.3 25.9-.2.6-.4 1.3-.7 1.9-1 3.3-2.1 6.6-3.2 9.8-2.3 6.7-4.5 13.4-6.8 20.2-1.7 5.1-3.4 10.3-5.2 15.5-.3.9-.6 1.8-.9 2.7-.5 1.6-1.1 3.3-1.6 4.9-1.4 4.1-2.8 8.2-3.5 12.6 1.6.8 3.2 1.6 4.7 2.4.7.4 1.3.7 2 1 4 2.1 7.7 4 12.3 4.6 2.8-3.2 5.5-6.3 8-9.8 3.6-5.1 6.3-9.4 12-12.2 6.5-2.9 13.7-3.1 20.4-.6 1.2.5 2.4 1.1 3.6 1.6 3.6 1.4 4.4 2.5 6 6 1.6 4 2.4 8.1 6.2 10.3 2.7.6 2.7.6 4.7 1.5 5.8 2.7 9.8 5.7 12 11.7.7 1.8 1.3 3.6 2 5.4 1.1 2.1 1.1 2.1 4.3 3.4 3.6.5 3.6.5 5.9 1.7 5.2 3.1 8.8 6.2 10.6 12.3.4 1.6.8 3.2 1.3 4.8 1 1.9 1 1.9 4.2 3.2 5.9 1.1 10 3.3 13.6 8.1 5.6 8.7 4.5 16.8 2.6 26.5-.2 1-.2 1-.4 2.1 1.3 1 2.7 2 4 3 5.8 3.8 11.1 5.2 18 4 5-2.8 8.2-7.4 9.9-12.9.1-3.1.1-3.1-1.5-5.5-.9-.8-1.7-1.6-2.5-2.4-.9-.9-1.8-1.7-2.7-2.6-1.4-1.3-1.4-1.3-2.8-2.7-1.9-1.7-3.7-3.5-5.5-5.2-1.6-1.6-3.3-3.1-4.9-4.7-2.2-2.2-4.3-4.4-6.7-6.4-3.4-2.5-5.1-4.5-6.3-8.6 5.8 1.9 10.2 6.9 14.1 11.6 2 2.4 4 4.4 6.4 6.4 1.8 1.5 3.5 3 5 4.7 5.4 6.5 10.9 12.7 19.5 14.3 5.6.1 9.7-.2 14-4 2.9-3.5 3.8-6.9 3.8-11.3-1.3-4.5-1.3-4.5-10.6-13.2-1.1-1.1-2.2-2.1-3.3-3.2-5.1-5-10.3-9.8-15.7-14.4-.6-.5-1.3-1-1.9-1.5-1.6-1.4-1.6-1.4-1.3-4.4 2.1-.2 2.1-.2 3.4 1.3 1.6 1.7 1.6 1.7 3.2 3.1 2.5 2 4.8 3.9 6.9 6.3 2.7 3.3 5.4 6.2 8.6 8.9 1.3 1.1 2.6 2.3 3.9 3.4.9.8 1.7 1.7 2.5 2.5.9.8 1.7 1.7 2.5 2.5 2.5 2.6 5 5 8 7 5.2.9 8.7 0 13-3 4.3-4.9 6.6-9.6 7.3-16.1-.3-1.9-.3-1.9-1.6-3.5-1.7-1.4-3-3-4.4-4.7-1.5-1.8-3-3.5-4.8-5-3.9-3.3-7.7-6.7-11.3-10.3-.7-.7-1.3-1.3-1.9-2-4-3.9-7.7-7.4-10.3-12.4 3-.3 3-.3 5 1.7.8.8 1.5 1.5 2.3 2.3s1.6 1.7 2.5 2.5c.9.9 1.7 1.8 2.6 2.7 3.2 3.3 6.4 6.5 9.6 9.8 1.6 1.7 3.3 3.4 5 5 .7 0 1.3 0 2 0 0 .7 0 1.3 0 2 .7 0 1.3 0 2 0 0 .7 0 1.3 0 2 .7 0 1.3 0 2 0 0 .7 0 1.3 0 2 4.1 2.7 7.2 2.6 12 2 5.5-2.5 8.6-6.6 11-12 .5-4.5.2-8-2-12-1-.3-2-.7-3-1 0-.7 0-1.3 0-2-1.4-.7-2.7-1.3-4-2 0-.7 0-1.3 0-2-.9-.8-1.8-1.6-2.7-2.3-11.2-9.7-11.2-9.7-22-19.9-.7-.8-1.5-1.5-2.2-2.2-2.7-2.5-5.4-5-8.1-7.6-2.4-2.4-4.8-4.8-7.3-7.1C59.5 84 57.2 82 55 80c-1.7-1.7-3.3-3.3-5-5-2.7-2.2-5.4-4.5-8-6.9-.7-.7-1.4-1.4-2.1-2.1-1.5-1.4-3-2.8-4.5-4.2-.7-.8-1.5-1.5-2.2-2.3-.8-.7-1.5-1.4-2.2-2.1-2-1.9-2-1.9-4-3.4-3.1-.9-4.4-1.3-7.4 0-7 4.3-14.3 7.8-21.8 11.2-.6.3-1.2.5-1.8.8-5.1 2.3-10.3 4.4-15.6 6.2C-34.2 76.5-47.3 76.3-61 69c0-2 0-2-1.4-3.4-1.6-1.5-1.6-1.5-2.8-3.3-4-8.1-4.1-17.6-1.9-26.2.7-3.2.7-3.2 3.1-4.1 4.3-1.8 8.6-3.7 12.9-5.8 1.4-.6 2.9-1.3 4.4-2 .7-.4 1.5-.7 2.3-1.1 2.6-1.3 5.3-2.5 8-3.8 1.2-.5 2.3-1.1 3.5-1.6 3.6-1.7 7.2-3.4 10.9-5 1.1-.5 2.2-1 3.2-1.5 2.3-1 4.5-2 6.7-2.9 1.1-.5 2.2-1 3.2-1.5 1.6-.7 1.6-.7 3.1-1.3 1.4-.7 1.4-.7 2.7-1.3C-1 3-1 3 0 0Z" transform="translate(240,163)"/>
                <path fill="REPLACE_WITH_COLOR" d="M0 0C-14.5-10.7-32-7.7-47.3-.8-48.5-.3-49.6.2-50.7.8-54.2 2.3-57.6 3.9-61 5.4-62.2 6-63.3 6.5-64.4 7c-5.4 2.5-10.8 5-16.2 7.5-5.9 2.7-11.7 5.3-17.5 8-.9.4-1.8.8-2.7 1.2-3.9 1.7-7.7 3.5-11.6 5.2-2.6 1-5.1 2.2-7.7 3.4-.7.4-1.5.8-2.2 1.2-2.3 1.2-2.3 1.2-4.1 2.5-1.8 5.4-1.8 11.6-.5 17.2 2.3 6 6.3 9.5 12 12.1 10.6 3.9 21.1 1.5 31.3-2.3 1-.4 1-.4 2-.8 7.3-2.8 14.5-5.7 21.4-9.4.8-.4 1.6-.9 2.5-1.3 1.7-.9 3.4-1.8 5.1-2.7 5-2.8 9.3-5.3 15.2-5.8 0 .7 0 1.3 0 2 2.3 2.1 4.5 3.8 7.3 5.3.6.2 1.1.5 1.7.7 0 .7 0 1.3 0 2 3.3 3.7 6.9 6.9 11.3 9.3.6.2 1.1.5 1.7.7 0 .7 0 1.3 0 2 .5.4 1 .8 1.5 1.2 2.3 1.7 4 3.4 6 5.4 1.8 1.9 3.3 3.3 5.7 4.6.6.3 1.2.5 1.8.8 0 .7 0 1.3 0 2 2.9 1.8 2.9 1.8 4.8 3.6.7.7 1.3 1.3 2 1.9 1.1 1.1 1.1 1.1 2.2 2.1.8.8 1.6 1.5 2.3 2.2 3.5 3.2 6.9 6.4 10.2 9.8 3.4 3.3 6.6 6.4 10.8 8.7.6.2 1.1.5 1.7.7 0 2 0 2 1.8 3.9.8.7 1.6 1.5 2.4 2.2 2.3 2.1 2.3 2.1 4.8 3.9 5.7 1.8 5.7 1.8 27-5 .1-3.5 0-6.7-.7-10.2-.5-1.8-.9-3.7-1.4-5.5-.2-.8-.4-1.5-.6-2.2-1.3-4.9-2.5-9.8-3.8-14.7-.3-1.1-.6-2.3-.8-3.5-1.8-7-3.6-14.1-5.2-21.2-.1-.7-.3-1.4-.4-2.1-.8-3.5-1.6-6.9-2.3-10.3-1.5-7-3.1-13.7-5.8-20.3-19.4-2.3-30.7-9.3-46-21C1.7 1.3.8.7 0 0Z" transform="translate(305.43359375,164.99609375)"/>
                <path fill="REPLACE_WITH_COLOR" d="M0 0C4.2.9 8.1 2.1 12.1 3.5c1.6.5 3.2 1.1 4.8 1.6.8.3 1.6.6 2.4.8 2.6.9 5.1 1.7 7.6 2.6.9.2 1.7.5 2.5.8 1.6.5 3.2 1 4.8 1.5 5.4 1.8 5.4 1.8 7.6 4 .4 4.9-.3 8.6-2 13.1-2.3 6.1-4.4 12.2-6.5 18.4C31 53.4 28.6 60.5 26 67.5c-.9 2.5-1.7 5-2.4 7.6-2.2 7.2-4.6 14.2-7 21.3-.6 1.7-1.1 3.3-1.7 4.9-.7 2.4-1.5 4.7-2.4 7.1-.2.7-.4 1.4-.7 2.2-1.7 5.1-1.7 5.1-4 6.2-8.4.9-15.7-1.8-23.5-4.5-2.3-.8-4.6-1.5-6.8-2.2-1.5-.5-2.9-1-4.4-1.5-.6-.2-1.3-.5-2-.7-4-1.4-6.7-2.8-9.3-6.1-.1-7.2 2.9-13.9 5.2-20.6 1.7-4.8 3.2-9.6 4.8-14.4.7-1.9 1.3-3.9 2-5.8 1-3.2 2.1-6.4 3.2-9.6.8-2.5 1.6-5 2.4-7.4 1-3 2-6 3-8.9 1.4-4.2 2.8-8.4 4.2-12.6.6-1.7 1.2-3.4 1.7-5.1.9-2.6 1.7-5.1 2.6-7.6.4-1.2.4-1.2.7-2.4C-5.7-.4-5.7-.4 0 0Z" transform="translate(92.16796875,165.20703125)"/>
                <path fill="REPLACE_WITH_COLOR" d="M0 0C-3.1-.6-3.1-.6-10.6 1.2c-1.5.4-2.9.7-4.4 1.1-1.1.3-1.1.3-2.3.6-2.3.5-4.7 1.1-7.1 1.6-.7.2-1.5.4-2.3.6-1.5.3-3 .6-4.5 1-4.9 1-9.6 2-13.8 4.9-1.1 3.2-1.1 5.5-.7 8.8.3 1 .5 2.1.8 3.1.4 1.9.9 3.8 1.3 5.8.2.8.4 1.5.6 2.3 2.2 8.8 4.4 17.7 6.6 26.5 1.7 6.4 3.3 12.8 4.5 19.4.5 3.3 1.3 6.5 2.3 9.8.7 2.4 1.5 4.8 2.1 7.2.1.8.3 1.5.5 2.2.3 1.4.7 2.9 1 4.3.7 3.4 1.4 6.6 3.1 9.6 4.6 2.5 4.6 2.5 17.4-.6.9-.2 1.7-.4 2.6-.6 2.8-.7 5.6-1.4 8.3-2.1.9-.3 1.7-.5 2.6-.7 5.5-1.4 13.7-1.9 17-7 .5-4.4-.4-8.3-1.4-12.5-.5-1.7-.9-3.5-1.3-5.3-.4-1.4-.4-1.4-.8-2.9-1-4.3-2.1-8.7-3.1-13-1.1-5-2.3-10-3.4-14.9-.9-3.6-1.7-7.2-2.6-10.8-.9-4.2-1.9-8.4-2.9-12.7-.4-1.6-.8-3.3-1.2-5-.5-2.4-1.1-4.8-1.7-7.2-.1-.7-.3-1.4-.5-2.2C5 7.5 3.7 3.8 0 0Z" transform="translate(406,171)"/>
                <path fill="REPLACE_WITH_COLOR" d="M0 0C4.1 2.3 6.3 5 7.8 9.4c.5 3 .8 6 1 9 .5 0 1.1 0 1.7 0 5.8-.2 9.7 0 14.4 3.7 2.9 3.6 4.9 7 4.8 11.8-.2 2.2-.5 4.4-.9 6.5 1.1 0 1.1 0 2.4-.1 10.5-.2 10.5-.2 15.6 3.1 0 .7 0 1.4 0 2 .6 0 1.3 0 2 0 2.6 5.4 3.3 9 3 15 0 .7 0 1.4 0 2 .7 0 1.4-.1 2.1-.1 6.6-.3 10.7-.2 15.9 4.1 3.5 5.1 4.5 9.9 3.5 16-.8 2.9-2 5.4-3.5 8-.7 0-1.4 0-2 0-.2.7-.4 1.4-.5 2.1-2.6 4.9-6.6 8.5-11.5 10.9-4.7 1.5-8.5 1-12.9-.8-3.7-2-6.2-4.4-8.1-8.2-.8-3.3-1-6.5-1-10-.6.2-1.2.4-1.8.5-5.2 1.2-10.3 1.4-15.1-1.1-4-3-6.6-5.6-8.1-10.4-.1-1.5-.1-3.1-.1-4.6 0-.9 0-1.7 0-2.5 0-.6 0-1.2.1-1.9-1.2.1-2.4.2-3.6.2-5.8 0-9.9-1.8-14.3-5.5-4.3-5.2-4.4-9.2-4.2-15.7-.9.1-.9.1-1.9.1-5.5.2-9.4.1-14.1-3.1-4.5-4.9-5.4-8.9-5.3-15.4.6-4.4 2.6-7.1 5.3-10.6.8-.9 1.5-1.8 2.2-2.8C-19.8 2.4-12.4-5.4 0 0Z" transform="translate(165.25,275.5625)"/>
            </svg>
            `,
            type: "toggle",
            status: true
        }]
    }, {
        label: "Debugging Visuals",
        id: "",
        type: "group",
        description: "Modules that help with debugging the mod's features.",
        icon: CONSOLE_ICON,
        settings: [{
            label: "Render Placement",
            id: "renderPlacements",
            description: "Draws ghost objects to where we'll place.",
            icon: SPIEK_ICON,
            type: "toggle",
            status: true
        }, {
            label: "Render Packet Count",
            id: "renderPacketCounter",
            description: "Draws a packet counter on top of the player.",
            icon: PACKAGE_ICON,
            status: true,
            type: "toggle"
        }, {
            label: "Show Activity",
            id: "showActivity",
            description: "Displays a live list of active modules and behaviors.",
            type: "toggle",
            icon: CONSOLE_ICON,
            status: true
        }, {
            label: "Render Ownership",
            id: "renderOwnership",
            description: "Draws the unqiue sid values on both players and game objects.",
            type: "toggle",
            icon: NAME_TAG_ICON,
            status: true
        }, {
            label: "Render Placement Times",
            id: "renderPlacementTime",
            description: "Shows runtimes for the 6 most recent placements.",
            type: "toggle",
            icon: CONSOLE_ICON,
            status: true
        }, {
            label: "Render Real Direction",
            id: "renderRealDir",
            description: "Renders the real direction of our player.",
            type: "toggle",
            status: true
        }]
    }, {
        label: "Render Grid",
        id: "renderGrid",
        description: "Draws the background grid.",
        icon: GRID_ICON,
        settings: [{
            label: "Static Grid",
            id: "staticGrid",
            description: "Makes the grid not resize with zoom.",
            type: "toggle",
            status: false
        }],
        type: "toggle",
        status: true
    }, {
        label: "Night Mode",
        id: "nightMode",
        description: "Renders a darker tint on the screen.",
        icon: MOON_ICON,
        type: "toggle",
        status: false
    }, {
        label: "Performance Mode",
        id: "performanceMode",
        description: "Draws at 1x pixel density. Less GPU work on high-DPI screens; the image looks slightly softer.",
        type: "toggle",
        status: false
    }, {
        label: "Reload Bars",
        id: "reloadBars",
        description: "Draws reload bars.",
        icon: `
        <svg viewBox="0 0 200 200" width="27" height="27">
            <g fill="REPLACE_WITH_COLOR" transform="translate(0, 200) scale(0.1, -0.1)" stroke="none">
                <path d="M276 1285c-56-20-113-80-137-145-17-46-20-72-17-160 3-95 6-110 34-160 18-32 49-68 73-85l43-30 706-3c500-2 718 0 745 8 55 16 120 85 142 149 13 41 16 76 13 159-4 117-20 161-74 216-65 64-19 61-789 63-579 2-707 0-739-12zm112-141c21-14 22-22 22-141 0-143-8-163-67-163-62 0-73 24-73 155 0 110 1 117 25 140 28 29 61 32 93 9zm190 0c21-14 22-22 22-141 0-104-3-130-17-145-20-22-71-24-101-2-21 14-22 22-22 138 0 123 6 147 40 159 28 10 55 7 78-9zm199-11c9-11 13-57 13-139 0-116-1-124-22-138-29-21-77-20-100 1-16 14-18 33-18 144 0 121 1 129 23 144 27 20 86 13 104-12zm178 2c24-23 25-30 25-140 0-130-11-155-72-155-60 0-68 18-68 161 0 121 1 129 22 143 32 23 65 20 93-9zm183 9c21-14 22-22 22-149 0-123-2-135-19-145-25-13-67-13-92 0-17 10-19 22-19 145 0 127 1 135 22 149 12 9 32 16 43 16s31-7 43-16zm190 0c21-14 22-22 22-141 0-104-3-130-17-145-22-24-77-24-103 2-18 18-20 33-20 139 0 117 1 120 26 140 32 25 61 27 92 5z"/>
            </g>
        </svg>
        `,
        settings: [{
            id: "renderTurretReload",
            status: false,
            label: "Render Turret Gear Reload",
            type: "toggle"
        }],
        type: "toggle",
        status: true
    }, {
        label: "Shame Counter",
        id: "renderShameCounter",
        description: "Draws a entities' shame count.",
        icon: SHAME_HAT_ICON,
        type: "toggle",
        status: true
    }, {
        type: "toggle",
        label: "Stacked Text",
        id: "stackedText",
        status: false,
        description: "Damage and healing text are merged.",
        icon: STACKED_ICON
    }, {
        label: "Render Names",
        id: "renderNames",
        description: "Draws player and ai names.",
        type: "toggle",
        icon: NAME_TAG_ICON,
        status: true
    }],
    console: [{
        label: "",
        id: "",
        type: "chat-log"
    }],
    configs: [{
        label: "Development Analytics",
        id: "improvementLogging",
        type: "toggle",
        description: "Allows the platform to automatically track and send anonymous logic and performance data to help make improvements.",
        icon: GEAR_ICON_2,
        settings: [{
            label: "Download Local Copy",
            description: "Downloads a local FPL file as well upon death instead of only sending it to the webhook.",
            id: "improvementLoggingLCopy",
            status: false,
            type: "toggle"
        }],
        // off by default: setting a webhook URL later must never start sending data without opt-in
        status: false
    }, {
        label: "Auto Save Configs",
        description: "Automatically saves setting configurations to local storage.",
        id: "autoSaveSettings",
        type: "toggle",
        status: true,
        icon: GEAR_ICON_2
    }, {
        label: "",
        id: "",
        type: "config-ui"
    }, {
        label: "",
        type: "saved-configs",
        id: ""
    }],
    experimentals: [{
        label: "",
        id: "",
        description: `Experimental toggles and module configurations. All modules listed are usually experimental algorithmic adjustments for modules in other categories. Modules under this section here may or may not be fully integrated with the rest of the client. By default, experimental toggles will not be automatically saved.`,
        type: "paragraph"
    }, {
        label: "preplacer dont round",
        id: "prenorounding",
        description: "makes preplace not round timing to the nearest int.",
        type: "toggle",
        neverSave: true,
        status: false
    }],
    credits: [{
        label: "",
        id: "",
        description: `By using this software, you acknowledge that the developers and anyone associated with this software are not responsible or liable for any direct, indirect, incidental, consequential, or other damages, losses, or issues of any kind arising from its use, including but not limited to data loss, system crashes, or other malfunctions.`,
        type: "paragraph"
    }, {
        id: "",
        label: "",
        type: "paragraph",
        description: `The falcon is a medium-sized bird of prey known worldwide for its extraordinary speed, sharp vision, and exceptional hunting precision, belonging to the genus Falco within the family Falconidae, a group of raptors that has fascinated humanity for thousands of years due to their aerial prowess, predatory dominance, and unique biological adaptations. These magnificent birds feature long, slender, pointed wings and streamlined, muscular bodies designed specifically for high-speed, highly agile flight, allowing them to perform astonishing maneuvers, rapid direction changes, and dramatic stoop dives that leave prey with virtually no time to react or escape. Unlike true hawks and eagles, which typically rely on their powerful feet and crushing talons to subdue and kill their victims, falcons possess a distinct notch on the edge of their upper beak known as a tomial tooth, a specialized anatomical adaptation that enables them to cleanly and rapidly sever the neck vertebra of their captured prey, typically consisting of smaller birds, rodents, bats, and large insects. Among the diverse members of this genus, the peregrine falcon (Falco peregrinus) stands as the undeniable king of speed, universally celebrated as the fastest member of the animal kingdom on Earth, capable of reaching breathtaking diving speeds well in excess of 200 miles per hour (320 kilometers per hour) when plummeting from immense altitudes to strike unsuspecting birds mid-air with devastating force. Beyond their unbelievable kinetic performance, falcons are equipped with some of the most advanced optical systems found anywhere in nature, possessing large, forward-facing eyes with a high concentration of photoreceptor cells and dual foveas, granting them a visual acuity estimated to be up to eight times sharper than that of a human, which allows them to spot tiny targets and track subtle movements across vast distances, open fields, or dense urban landscapes with microscopic detail. Their plumage varies widely depending on the specific species, age, and geographic habitat, ranging from the slate-gray uppers and barred underparts of the peregrine to the sandy, mottled browns of the desert-dwelling lanner falcon and the bright, colorful rufous tones of the diminutive American kestrel, yet almost all species share signature facial markings such as dark vertical malar stripes—often referred to as "mustaches"—which are believed to reduce sun glare during intense aerial pursuits, much like the black paint worn by modern athletes under their eyes. Geographically, falcons represent one of the most widely distributed avian families on the planet, occupying every continent except Antarctica, thriving in an incredible range of environments that includes arctic tundras, arid deserts, lush grasslands, rugged mountain ranges, coastal cliffs, dense woodlands, and increasingly, bustling metropolitan cities where towering skyscrapers and concrete bridges serve as artificial cliff sides for nesting while abundance of urban pigeons provides an endless food supply. Their breeding and nesting behavior is similarly unique; most falcon species do not construct elaborate stick nests of their own, choosing instead to lay their eggs on bare rock ledges, scrape hollows on cliff faces, hollow tree cavities, abandoned nests built by crows or hawks, or man-made nest boxes provided by conservationists. Female falcons are generally noticeably larger and heavier than their male counterparts—a phenomenon known as reverse sexual dimorphism—which allows the pair to hunt different sizes of prey within their shared territory, thereby maximizing their food gathering efficiency while raising their hungry nestlings, known as eyasses, who depend on both parents for intense feeding, thermal protection, and flight training during their early weeks of life. Throughout human history, the falcon has held a deeply symbolic and functional relationship with civilization, most famously demonstrated through the ancient art of falconry, a traditional practice originating over four thousand years ago in the steppes of Central Asia and the Middle East, where humans trained these wild raptors to hunt alongside them in a partnership built on trust, precise conditioning, and mutual benefit rather than force or coercion. In ancient Egypt, the falcon was revered as a divine creature, personified by Horus, the sky god depicted with a falcon's head whose eyes represented the sun and the moon, symbolizing protection, kingship, and celestial power, while in medieval European feudal societies, owning and flying specific falcon species was strictly dictated by social rank, with noble gyrfalcons reserved for kings and smaller kestrels assigned to servants and priests. Despite their historical prominence and natural dominance, many falcon populations faced catastrophic declines in the mid-twentieth century due to human activity, particularly the widespread agricultural use of synthetic chemical pesticides like DDT, which accumulated up the food chain, caused severe eggshell thinning, and led to devastating reproductive failures that brought species like the peregrine falcon dangerously close to total extinction across North America and Europe. Fortunately, thanks to landmark environmental legislation, the total banning of DDT, and groundbreaking international conservation initiatives—including captive breeding programs, artificial nest monitoring, and reintroduction efforts led by organizations such as The Peregrine Fund—falcon populations experienced one of the most miraculous wildlife recoveries in modern history, ultimately leading to their removal from endangered species lists and cementing their status as a global symbol of successful wildlife management and ecological resilience. Today, these apex aerial predators continue to thrive across both wild wilderness areas and modern urban centers, continuing to captivate researchers, birdwatchers, and communities worldwide with their unmatched flight mechanics, fierce predatory intelligence, rich cultural legacy, and sheer physical beauty as they command the open skies with effortless mastery.`
    }]
};
