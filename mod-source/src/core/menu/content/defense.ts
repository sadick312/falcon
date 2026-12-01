// Settings in the defense tab. Plain data: Menu.ts builds the UI from it.
import { IMenuItem } from "../types";
import { CONSOLE_ICON, HEALING_ICON, PUNCH_ICON, SHIELD_ICON, SPIEK_ICON } from "../icons";

export const defenseSettings: IMenuItem[] = [
    {
        label: "",
        id: "",
        description: `This module offers multiple toggles to customize the defensive modules in the script. Click the settings button to adjust sub-settings for each module.`,
        type: "paragraph"
    },
    {
        label: "Defense System",
        description: "Manage the mod's main defensive system.",
        id: "",
        type: "group",
        icon: SHIELD_ICON,
        settings: [
            {
                label: "Pattern Recognition",
                id: "usePatternRec",
                description: "Adapts defensive calculations based on common enemy attack patterns.",
                icon: CONSOLE_ICON,
                type: "toggle",
                status: true
            },
            {
                label: "Pattern Recognition Timer In Ticks",
                id: "patternRecTickTimer",
                hidden: true,
                description:
                    "Pattern Recognition forgets a spike-tick pattern after 46 server ticks without spikes (just over 5 s), counted in ticks. Off: 5 s of real time, so a lag spike can make it forget early.",
                type: "toggle",
                status: false
            },
            {
                label: "Auto Healing",
                id: "autoHeal",
                description: "Responds to dangers by auto healing.",
                icon: HEALING_ICON,
                type: "toggle",
                settings: [
                    {
                        label: "Shame-Safe Healing",
                        id: "shameSafeHealing",
                        description:
                            "At 7 shame, doesn't eat within 120 ms of a hit: in 1.8.2 that food would reach 8 shame, lock eating for 30 s and not even heal. It waits for the next tick instead, when eating lowers shame.",
                        type: "toggle",
                        status: false
                    },
                    {
                        label: "Exact Threat Reload",
                        id: "exactThreatReload",
                        hidden: true,
                        description:
                            "Counts an enemy weapon's damage for the next tick only when it is fully reloaded now, which is exactly when its hit can land next tick. Off: counts it from 90% reloaded, which sometimes counts a slow weapon a tick early (extra heals and soldier helmets for nothing). On a laggy server a fast weapon can very rarely be a tick sooner than counted.",
                        type: "toggle",
                        status: false
                    },
                    {
                        label: "Ping-Aware Defense",
                        id: "pingAwareDefense",
                        description:
                            "With a round trip over one server tick (~111 ms), your hat or food reaches the server a tick late, so an enemy weapon that finishes reloading by then also counts as a threat. No effect at lower ping.",
                        type: "toggle",
                        status: false
                    },
                    {
                        label: "Don't Top Up Small Losses",
                        id: "noSmallTopUp",
                        description:
                            "When nothing can hit you this tick, doesn't eat to get back less health than one food heals (e.g. 3 HP with a cookie). Danger healing is unchanged.",
                        type: "toggle",
                        status: false
                    },
                    {
                        label: "Exact Trap Distance",
                        id: "exactTrapDistance",
                        hidden: true,
                        description:
                            "Counts you as stuck in an enemy trap only within 45 px of it, the distance at which the game really locks you. Off (classic): within 50.5 px, so for the last few pixels before a trap Falcon thinks you're stuck when you aren't (Auto Break swings at it, hats and instas act as if you can't move). Affects everything that checks whether you're trapped.",
                        type: "toggle",
                        status: false
                    },
                    {
                        label: "Resync Predicted Speed",
                        id: "resyncPredictedSpeed",
                        hidden: true,
                        description:
                            "Starts each tick's prediction of where you'll be with your real speed. Off (classic): the speed is kept from the last prediction, so after one predicted spike bounce Falcon thinks you hit the spike every tick, and Auto Heal eats right after hits (+1 shame each time) for damage that never comes.",
                        type: "toggle",
                        status: false
                    },
                    {
                        label: "Exact Break Hit Count",
                        id: "exactBreakHits",
                        hidden: true,
                        description:
                            "Counts how many hits break a trap or spike exactly: one whose health is an exact multiple of a hit's damage breaks on that hit. Off: counts one hit too many in that case (the classic count). Used by the Hat System (can a trapped dagger enemy get out) and Auto Breaker.",
                        type: "toggle",
                        status: false
                    }
                ],
                status: true
            },
            {
                label: "Hat Switching",
                id: "defensiveHatSwitching",
                description: "Allows the action of hat switching to mitigate potential damages.",
                icon: SHIELD_ICON,
                type: "toggle",
                status: true
            },
            {
                label: "Classic Hat Switching",
                id: "classicHatSwitching",
                description:
                    "Everyday hats like a classic MooMoo hat changer: Soldier Helmet with an enemy within 300, else Flipper Hat in the river, Winter Cap in the snow, Booster Hat while moving, Soldier Helmet when still. Combos, defense, bull ticks, EMP and breaking hats work as before.",
                icon: SHIELD_ICON,
                type: "toggle",
                status: false
            },
            {
                label: "Remember Sent Equips",
                id: "rememberSentEquips",
                hidden: true,
                description:
                    "Doesn't send the same hat or accessory again while the last one is still on its way to the server (useful above ~110 ms ping). Saves packets and lets the accessory go out sooner. Which items are worn doesn't change.",
                icon: SHIELD_ICON,
                type: "toggle",
                // On by default since 24 Nov 2026: in the hat report at ~300 ms ping it cut duplicate equips 250 -> 2
                // and wrong-hat damage 225 -> 180, with the same results at normal ping.
                status: true
            },
            {
                label: "Blood Wings Optimizations",
                id: "bloodWingsOptimizations",
                description:
                    "While hurt, wears Blood Wings for melee hits on enemies (heals 20% of the damage, without shame). At 4+ shame, Auto Heal lets such a hit heal instead of eating.",
                type: "toggle",
                status: false,
                icon: `
            <svg width="35px" height="35px" viewBox="0 0 122.88 57.38">
                <g>
                    <path fill="REPLACE_WITH_COLOR" d="M52.2 57.4C43.9 43 22.9 55.2 17.8 38.2c5.3 1.5 9.4 1.5 12.9.3C14.3 36.2 6.9 30.4 6.5 21c5.3 3.4 10.1 4.8 14.6 4.6C6.6 19.3-2.3 7.4.5 0 9.1 6.8 14.2 10.1 18.6 12c8.6 3.9 17.5 5.2 26.1 10.5 8.2 5 13.7 12 13.3 21.3-.2 4.5-2 9-5.8 13.6Zm18.5 0C79 43 100 55.2 105 38.2c-5.3 1.5-9.4 1.5-12.9.3 16.4-2.3 23.8-8.1 24.2-17.5-5.3 3.4-10.1 4.8-14.6 4.6 14.5-6.3 23.4-18.2 20.6-25.6-8.5 6.8-13.7 10-18 12-8.6 3.9-17.5 5.2-26.1 10.5-8.2 5-13.7 12-13.3 21.3.2 4.5 2 9 5.8 13.6Z"/>
                </g>
            </svg>
            `
            },
            {
                label: "Angel Wings Regen",
                id: "angelWingsRegen",
                hidden: true,
                description:
                    "While hurt and no enemy is close, wears Angel Wings (3 health a second, without shame) instead of Monkey Tail.",
                type: "toggle",
                status: false,
                icon: `
            <svg width="35px" height="35px" viewBox="0 0 122.88 57.38">
                <g>
                    <path fill="REPLACE_WITH_COLOR" d="M52.2 57.4C43.9 43 22.9 55.2 17.8 38.2c5.3 1.5 9.4 1.5 12.9.3C14.3 36.2 6.9 30.4 6.5 21c5.3 3.4 10.1 4.8 14.6 4.6C6.6 19.3-2.3 7.4.5 0 9.1 6.8 14.2 10.1 18.6 12c8.6 3.9 17.5 5.2 26.1 10.5 8.2 5 13.7 12 13.3 21.3-.2 4.5-2 9-5.8 13.6Zm18.5 0C79 43 100 55.2 105 38.2c-5.3 1.5-9.4 1.5-12.9.3 16.4-2.3 23.8-8.1 24.2-17.5-5.3 3.4-10.1 4.8-14.6 4.6 14.5-6.3 23.4-18.2 20.6-25.6-8.5 6.8-13.7 10-18 12-8.6 3.9-17.5 5.2-26.1 10.5-8.2 5-13.7 12-13.3 21.3.2 4.5 2 9 5.8 13.6Z"/>
                </g>
            </svg>
            `
            }
        ]
    },
    {
        label: "Safe Walk",
        id: "safeWalk",
        description: "Prevents walking into dangerous or annoying buildings.",
        icon: SPIEK_ICON,
        type: "toggle",
        settings: [
            {
                id: "safeWalkIgnoreMyTps",
                label: "Ignore My Teleports",
                description: "Safe walk doesn't stop you from walking into your own teleports.",
                type: "toggle",
                status: true
            },
            {
                id: "safeWalkIgnoreAllyBoostPads",
                label: "Ignore Allied Boost Pads",
                description: "Safe walk doesn't stop you from walking into boost pads placed by allies.",
                type: "toggle",
                status: true
            }
        ],
        status: true
    },
    {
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
        settings: [
            {
                label: "Switch Back To",
                id: "selectBestWeapon:switchBack",
                description:
                    "The weapon held when nothing else needs one. Classic: Great Hammer with a Polearm or Katana, otherwise the primary.",
                type: "select",
                options: [
                    {
                        label: "Classic",
                        value: "classic"
                    },
                    {
                        label: "Primary",
                        value: "primary"
                    },
                    {
                        label: "Secondary",
                        value: "secondary"
                    },
                    {
                        label: "Last (the weapon before Falcon's last automatic switch)",
                        value: "last"
                    }
                ],
                status: "classic"
            },
            {
                label: "Manual Weapon Override — Resume",
                id: "manualOverride:resume",
                description: "Picking a weapon with a number key pauses automatic weapon switching; this sets when it resumes.",
                type: "select",
                options: [
                    {
                        label: "When I re-enable (press primary weapon key or Resume key)",
                        value: "reenable"
                    },
                    {
                        label: "On my next attack",
                        value: "attack"
                    },
                    {
                        label: "After N seconds",
                        value: "seconds"
                    }
                ],
                status: "reenable",
                onChange: (menu) => menu.rerender()
            },
            {
                label: "Manual Override Seconds",
                id: "manualOverride:seconds",
                description: 'With "After N seconds", how long a manual weapon pick pauses automatic weapon switching.',
                type: "slider",
                min: 1,
                max: 30,
                step: 1,
                status: 3,
                visibleIf: (menu) => menu.getValue("manualOverride:resume") === "seconds"
            }
        ],
        status: true
    },
    {
        label: "Auto Object Breaker",
        id: "walkBreaker",
        description: "Automatically breaks spikes, traps, and teleports.",
        icon: `
        <svg viewBox="0 0 360 360" width="29" height="29">
            <path fill="REPLACE_WITH_COLOR" d="M0 0C-12.5-8.7-30.4 1.8-39.4 11c-2.5 2.8-4.6 4.8-8.1 6.3-2-1.9-3.6-3.7-6-5-3 .2-4.7.7-7.1 2.5-.7.7-1.3 1.4-2 2.1-.8.8-1.6 1.5-2.4 2.3s-1.6 1.7-2.5 2.5c-1.7 1.7-3.5 3.5-5.2 5.2-2.8 2.8-5.5 5.6-8.3 8.3-1.8 1.8-3.6 3.6-5.4 5.4-.9.9-1.8 1.7-2.6 2.6-.9.8-1.7 1.7-2.5 2.5-.8.8-1.6 1.6-2.4 2.3-2.5 2.6-3.5 3.9-4.4 7.4-.2 2.9-.2 2.9 1.2 5 1.7 1.8 1.7 1.8 2.4 3.8.5 2.2.5 2.2-1.2 3.9-1.5 1.3-2.9 2.6-4.3 3.9-8.2 8.2-13.4 18.1-13.7 29.8.1 5 1.1 7.2 4.7 10.8 1.8 1.8 3.5 3.5 5.3 5.2 1.9 1.9 3.8 3.9 5.6 5.8 1.1 1 2.1 2 3.1 3.1 3 3 6 6 9 8.9.9.9 1.8 1.8 2.7 2.7 3.6 3.5 6.3 6.6 11.2 7.7 1 0 1.9-.1 2.9-.2 10-.6 17.9-4 25.7-10.2.5-.4 1.1-.9 1.6-1.3 2.7-2.2 5.2-4.3 7-7.3.2-.6.4-1.2.6-1.7 1 .3 2 .6 3 1 2.3 2.1 2.3 2.1 5 4 3.4-.2 5.5-.6 8.2-2.6.7-.7 1.4-1.4 2.1-2 1.2-1.2 1.2-1.2 2.3-2.4.9-.8 1.7-1.6 2.5-2.5 1.8-1.7 3.5-3.5 5.3-5.2 2.7-2.8 5.4-5.6 8.2-8.3 1.8-1.8 3.6-3.6 5.4-5.4.9-.9 1.8-1.8 2.6-2.6.9-.9 1.7-1.7 2.5-2.5 1.2-1.2 1.2-1.2 2.3-2.4 2.3-2.3 3.5-3.7 4.4-6.8.2-2.3.2-2.3-.8-4-1.4-1.4-2.7-2.8-4-4.3.8-3.1.8-3.1 3.1-5.2 9.1-8.5 16-17.8 17.2-30.5.1-5.5-.2-9-3.9-13.2-.7-.7-1.4-1.3-2-1.9-2.1-2.1-4.2-4-6.4-5.9-2.8-2.5-5.6-4.9-8.1-7.7C9.8 9.7 5.2 4.6 0 0Z" transform="translate(158.48046875, 47.72265625)" />
            <path fill="REPLACE_WITH_COLOR" d="M0 0C-2.8 0-2.8 0-6.6 3.7c-.5.6-1.1 1.1-1.6 1.7-1.2 1.2-2.3 2.3-3.5 3.5-1.8 1.9-3.6 3.7-5.5 5.5-1.2 1.2-2.4 2.4-3.6 3.6-.6.6-1.1 1.2-1.7 1.7-2.8 2.8-5.3 5.1-6.6 8.9 0 2.3 0 2.3 1.6 4.7 1.2 1.3 1.2 1.3 2.4 2.5 1.2 1.3 1.2 1.3 2.3 2.6 3.8 4.1 7.6 8.2 11.2 12.4 3.3 3.8 6.7 7.6 10.1 11.4C-.3 63.7-.3 63.7.8 65c4.8 5.4 9.7 10.8 14.6 16.1 2.4 2.6 4.8 5.2 7.1 7.9 3.3 3.8 6.7 7.5 10.1 11.2 5.8 6.2 11.5 12.4 16.9 18.9 3 3.5 5.9 6.9 9 10.3 2 2.2 4 4.4 5.9 6.6 3.4 3.9 6.8 7.7 10.2 11.5 2.3 2.6 4.7 5.1 6.9 7.8 3.5 4.1 7.2 9.1 12.1 11.7 2.6-.3 3.9-.9 6-2.6.7-.7 1.4-1.4 2.1-2 1.2-1.2 1.2-1.2 2.4-2.3.9-.9 1.7-1.7 2.5-2.5 1.8-1.7 3.5-3.5 5.3-5.3 2.8-2.8 5.5-5.6 8.3-8.3 1.8-1.8 3.6-3.6 5.5-5.4.9-.9 1.7-1.7 2.6-2.6.9-.8 1.7-1.7 2.5-2.5 1.2-1.2 1.2-1.2 2.3-2.4 2.1-2.1 2.1-2.1 3.5-4.1.3-2.9.5-4.3-1.3-6.6-.6-.5-1.2-.9-1.7-1.4-.8-.7-.8-.7-1.7-1.5-3-2.6-6.1-5.3-9-8-4.1-3.7-8.2-7.5-12.4-11.1-2.1-1.9-4.3-3.7-6.4-5.6-3.8-3.5-7.7-6.9-11.6-10.3-3-2.6-6-5.3-9-8-2.3-2.1-4.7-4.2-7-6.3-6.5-5.9-13.1-11.9-19.7-18-6.9-6.3-13.8-12.7-20.9-18.9-3.1-2.7-6.2-5.4-9.2-8.2-5.5-5.2-11-10.3-16.7-15.3-.6-.5-1.2-1-1.8-1.6C5.6 3.9 3.1 1.7 0 0Z" transform="translate(178.192626953125, 149.02001953125)" />
        </svg>
        `,
        settings: [
            {
                label: "Closest First",
                id: "walkBreaker:closestFirst",
                description:
                    "When several enemy buildings are in reach: spikes first, then the closest, then the one with the least health. Off = the classic order (spikes first, the rest as stored).",
                type: "toggle",
                status: false
            },
            {
                label: "Detection Range",
                id: "walkBreaker:detectRange",
                description:
                    "How much farther than your weapon's reach the breaker looks for enemy buildings. It still only swings at buildings in real reach. 0 = classic (only buildings in reach).",
                type: "slider",
                min: 0,
                max: 300,
                step: 10,
                status: 0
            },
            {
                label: "Walk To Targets",
                id: "walkBreaker:walkToTarget",
                description:
                    "Walks towards an enemy building in Detection Range until it is in reach: spikes first, then the closest, then the one with the least health. Only while you aren't moving yourself, Shift isn't held and no enemy player is within 300. Needs Detection Range above 0.",
                type: "toggle",
                status: false
            },
            {
                label: "Show Range",
                id: "walkBreaker:showRange",
                description:
                    "Draws your break reach (white) and Detection Range (yellow) around you, and marks the building being hit (red) or walked to (yellow).",
                type: "toggle",
                status: false
            }
        ],
        type: "toggle",
        status: true
    },
    {
        label: "Defensive Knockbacks",
        id: "defensiveKB",
        description:
            "Uses highly 'advanced' complex spatial trigonometry to determine perfect knockback vectors to knock enemies away for defensive purposes.",
        type: "toggle",
        icon: PUNCH_ICON,
        settings: [
            {
                label: "Require Turret Bullet",
                id: "defKBRequireTurret",
                type: "toggle",
                description: "Only executes defensive knockbacks only when primary AND turret is fully reloaded.",
                status: true
            }
        ],
        status: true
    },
    {
        // Settings for the advanced defence system. Everything starts off; these are kept across reloads even with
        // Auto Save Configs off (see ../persistentSettings.ts).
        label: "Advanced Defence",
        description:
            "Settings of the advanced defence system. Everything here is off until you turn it on, and is remembered after a reload.",
        id: "",
        type: "group",
        icon: SHIELD_ICON,
        settings: [
            {
                label: "Advanced Defence",
                id: "defenceSystem",
                description: "Turns the advanced defence system on. The options below only work while this is on.",
                type: "toggle",
                status: false
            },
            {
                label: "Threat Detection",
                id: "defenceThreatDetection",
                description: "Watches enemies within Defence Range and rates how dangerous each one is.",
                type: "toggle",
                status: false
            },
            {
                label: "Movement Prediction",
                id: "defencePrediction",
                description: "Predicts where enemies will be over the next ticks (see Prediction Horizon).",
                type: "toggle",
                status: false
            },
            {
                label: "Attack Prediction",
                id: "defenceAttackPrediction",
                description: "Predicts when an enemy's weapon can hit you, from its reload and distance.",
                type: "toggle",
                status: false
            },
            {
                label: "Defensive Placement",
                id: "defencePlacement",
                description: "Places buildings between you and a threat to block it.",
                type: "toggle",
                status: false
            },
            {
                label: "Emergency Walls",
                id: "defenceEmergencyWalls",
                description: "Places walls around you when your health drops to the Health Threshold or below.",
                type: "toggle",
                status: false
            },
            {
                label: "Emergency Spikes",
                id: "defenceEmergencySpikes",
                description: "Places spikes around you when your health drops to the Health Threshold or below.",
                type: "toggle",
                status: false
            },
            {
                label: "Trap Escape",
                id: "defenceTrapEscape",
                description: "Tries to get you out of an enemy trap.",
                type: "toggle",
                status: false
            },
            {
                label: "Defensive Movement",
                id: "defenceMovement",
                description: "Moves you away from threats.",
                type: "toggle",
                status: false
            },
            {
                label: "Health Threshold",
                id: "defenceHealthThreshold",
                description: "Emergency actions start when your health is at or below this.",
                type: "slider",
                min: 10,
                max: 100,
                step: 5,
                status: 40
            },
            {
                label: "Defence Range",
                id: "defenceRange",
                description: "How far away an enemy can be and still count as a threat.",
                type: "slider",
                min: 100,
                max: 1000,
                step: 10,
                status: 400
            },
            {
                label: "Prediction Horizon",
                id: "defenceHorizon",
                description: "How many server ticks (about 111 ms each) ahead the predictions look.",
                type: "slider",
                min: 1,
                max: 5,
                step: 1,
                status: 2
            },
            {
                label: "Priority",
                id: "defencePriority",
                description: "What the system does first when it can't do everything in one tick.",
                type: "select",
                options: [
                    {
                        label: "Balanced",
                        value: "balanced"
                    },
                    {
                        label: "Survival First (heal, walls)",
                        value: "survival"
                    },
                    {
                        label: "Placement First (block, trap escape)",
                        value: "placement"
                    }
                ],
                status: "balanced"
            },
            {
                label: "No New Combos In Emergency",
                id: "defenceBlockCombos",
                hidden: true,
                description:
                    "While the advanced defence is in EMERGENCY or ESCAPING, no new attack combo starts (instas, bull hits, syncs: they swap off your defensive hat). A combo already running finishes. Off: attacks start as usual.",
                type: "toggle",
                status: false
            },
            {
                label: "Defence Debug",
                id: "defenceDebug",
                description: "Logs and shows what the advanced defence system decides, for troubleshooting.",
                type: "toggle",
                status: false
            }
        ]
    }
];
