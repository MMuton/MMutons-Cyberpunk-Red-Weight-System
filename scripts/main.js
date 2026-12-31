const MODULE_ID = "mmutons-cyberpunk-red-weight-system";
const VAS_ID = "mmutons-cyberpunk-red-vas";

const { ApplicationV2, DialogV2 } = foundry.applications.api;

const CONTAINER_CATEGORIES = ["ammo", "armor", "clothing", "cyberdeck", "cyberware", "drug", "gear", "upgrade", "program", "weapon"];

const ITEM_TYPE_TO_CATEGORY = { itemUpgrade: "upgrade" };

const NON_PHYSICAL_TYPES = new Set(["criticalInjury", "netarch", "role", "skill"]);

const CONTAINER_TYPE_LABELS = {
    multi: "Multi-Functional Container",
    ammo: "Ammo Container",
    armor: "Armor Container",
    clothing: "Clothing Container",
    cyberdeck: "Cyberdeck Container",
    cyberware: "Cyberware Container",
    drug: "Drug Container",
    gear: "Gear Container",
    upgrade: "Upgrade Container",
    program: "Program Container",
    weapon: "Weapon Container"
};

const CONTAINER_SHORT_LABELS = {
    multi: "MULT", ammo: "AMMO", armor: "ARMR", clothing: "CLTH", cyberdeck: "CYBD", cyberware: "CYBW",
    drug: "DRUG", gear: "GEAR", upgrade: "UPGD", program: "PRGM", weapon: "WEAP"
};

const CONTAINER_ICON_OPTIONS = [
    "fa:box-open", "fa:briefcase", "fa:backpack", "fa:gun", "fa:toolbox",
    "fa:first-aid", "fa:radiation", "fa:gem", "fa:circle-stop", "fa:sd-card"
];

const EQUIPPED_LABELS = { 0: "weightless", 0.33: "1/3 weight", 0.5: "1/2 weight" };

function esc(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function num(value, fallback) {
    if (value === null || value === undefined || value === "") return fallback;
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function round1(value) {
    return Math.round(value * 10) / 10;
}

function fmt(value) {
    const rounded = round1(value).toFixed(1);
    return rounded.endsWith(".0") ? rounded.slice(0, -2) : rounded;
}

function parseAdjustment(value) {
    if (typeof value === "number") return Number.isFinite(value) ? { value, percent: false } : null;
    const text = String(value ?? "").trim().replace(",", ".");
    if (text === "") return { value: 0, percent: false };
    const match = text.match(/^([+-]?(?:\d+\.?\d*|\.\d+))\s*(%?)$/);
    if (!match) return null;
    return { value: Number(match[1]), percent: match[2] === "%" };
}

function formatAdjustment(upgradeData) {
    const value = num(upgradeData?.additionalWeight, 0);
    return upgradeData?.additionalWeightPercent ? `${value}%` : `${value}`;
}

function toElement(html) {
    return html instanceof HTMLElement ? html : html?.[0] ?? null;
}

function createElement(html) {
    const template = document.createElement("template");
    template.innerHTML = html.trim();
    return template.content.firstElementChild;
}

function childMatching(parent, selector) {
    return [...(parent?.children ?? [])].find(child => child.matches(selector)) ?? null;
}

function findTab(html, name) {
    return toElement(html)?.querySelector(`.tab[data-tab="${name}"]`) ?? null;
}

class WeightSystemCompendiumCloner extends ApplicationV2 {
    async render() {
        WeightSystem.openCompendiumClonerDialog();
        return this;
    }
}

class WeightSystem {
    static MODULE_ID = MODULE_ID;

    static updateTimeouts = new Map();
    static notificationCooldowns = new Map();

    static initialize() {
        console.log("MMuton's Weight System | Initializing...");
        this.registerSettings();
        this.registerHooks();
    }

    static registerSettings() {
        game.settings.register(MODULE_ID, "enableWeightSystem", {
            name: "Enable Weight System",
            hint: "Enable weight tracking for player characters",
            scope: "world",
            config: true,
            type: Boolean,
            default: true,
            requiresReload: true
        });

        game.settings.register(MODULE_ID, "capacityCalculation", {
            name: "Capacity Calculation Method",
            hint: "How to calculate maximum carry capacity",
            scope: "world",
            config: true,
            type: String,
            choices: {
                "body": "BODY × Multiplier",
                "custom": "Custom Fixed Value"
            },
            default: "body"
        });

        game.settings.register(MODULE_ID, "baseWeightMultiplier", {
            name: "Capacity Multiplier (BODY × N)",
            hint: "Multiply BODY stat by this value (only used if calculation method is BODY × Multiplier)",
            scope: "world",
            config: true,
            type: Number,
            default: 3,
            range: { min: 1, max: 10, step: 0.5 }
        });

        game.settings.register(MODULE_ID, "customCapacity", {
            name: "Custom Capacity Value",
            hint: "Fixed carry capacity for all characters (only used if calculation method is Custom Fixed Value)",
            scope: "world",
            config: true,
            type: Number,
            default: 30,
            range: { min: 5, max: 200, step: 5 }
        });

        game.settings.register(MODULE_ID, "maxCarryCapacity", {
            name: "Maximum Carry Capacity",
            hint: "Upper limit on any character's carry capacity, whatever their BODY or cyberware bonuses. 0 = no limit.",
            scope: "world",
            config: true,
            type: Number,
            default: 0,
            onChange: () => WeightSystem.onCapacityRulesChanged()
        });

        game.settings.register(MODULE_ID, "equippedWeaponWeight", {
            name: "Equipped Weapon & Armor Weight",
            hint: "How much weight equipped weapons and armor contribute to carried weight",
            scope: "world",
            config: true,
            type: String,
            choices: {
                "0": "No weight",
                "0.33": "1/3 weight",
                "0.5": "1/2 weight",
                "1": "Full weight"
            },
            default: "0.33"
        });

        game.settings.registerMenu(MODULE_ID, "compendiumClonerMenu", {
            name: "Clone Compendium with Weights",
            label: "Open Cloner",
            hint: "Create a copy of a compendium with preset item weights applied.",
            icon: "fas fa-copy",
            type: WeightSystemCompendiumCloner,
            restricted: true
        });

        game.settings.register(MODULE_ID, "showSyncButton", {
            name: "Show Weight Sync Button",
            hint: "Display a button on character sheets to sync item weights from weighted compendiums and the Items Directory.",
            scope: "world",
            config: true,
            type: Boolean,
            default: false
        });

        game.settings.register(MODULE_ID, "includeUpgradeWeight", {
            name: "Include Upgrade Weight",
            hint: "When enabled, installed item upgrades (attachments) add their weight to the item they are installed in. When disabled, installed upgrades weigh nothing.",
            scope: "world",
            config: true,
            type: Boolean,
            default: true
        });

        game.settings.register(MODULE_ID, "excludeOwnedItems", {
            name: "Exclude 'Owned' Items from Weight",
            hint: "Items marked as 'Owned' (not 'Equipped' or 'Carried') contribute zero weight and hide their weight display.",
            scope: "world",
            config: true,
            type: Boolean,
            default: false
        });

        game.settings.register(MODULE_ID, "immobilizeAtDoubleCapacity", {
            name: "Can't Move at Double Capacity",
            hint: "A character carrying twice their carry capacity or more can't move their token (e.g. capacity 10, carrying 20). The GM can still move them.",
            scope: "world",
            config: true,
            type: Boolean,
            default: false,
            onChange: () => WeightSystem.refreshAllImmobile()
        });

        game.settings.register(MODULE_ID, "overencumbranceInjury", {
            name: "Add Critical Injury upon Over-encumbrance",
            hint: "When a character goes over their carry capacity, the Critical Injury named below is added to them. It is removed again once they are back under capacity.",
            scope: "world",
            config: true,
            type: Boolean,
            default: false,
            onChange: () => WeightSystem.syncAllOverencumbranceInjuries()
        });

        game.settings.register(MODULE_ID, "overencumbranceInjuryName", {
            name: "Over-encumbrance Critical Injury Name",
            hint: "Exact name of the Critical Injury to add. It has to be in the Items sidebar (Items Directory).",
            scope: "world",
            config: true,
            type: String,
            default: "",
            onChange: () => WeightSystem.syncAllOverencumbranceInjuries({ replace: true })
        });

        game.settings.register(MODULE_ID, "vehicleCargoCapacity", {
            name: "Vehicle Cargo Capacity",
            hint: "Maximum cargo capacity for vehicles. Only works with MMuton's CPR Vehicle Actor Sheet installed.",
            scope: "world",
            config: true,
            type: Number,
            default: 10,
            range: { min: 10, max: 500, step: 10 }
        });

        game.settings.register(MODULE_ID, "popupNotifications", {
            name: "Pop-up Notifications",
            hint: "Full: every pop-up, including overweight warnings and items going in and out of containers. Minimal: only when something you tried didn't happen (can't move, container full, etc.). None: no pop-ups, problems are written to the console (F12) instead.",
            scope: "world",
            config: true,
            type: String,
            choices: {
                "full": "Full",
                "minimal": "Minimal",
                "none": "None"
            },
            default: "minimal"
        });

        game.settings.register(MODULE_ID, "showContainerNotifications", {
            scope: "world",
            config: false,
            type: Boolean,
            default: false
        });

        game.settings.register(MODULE_ID, "twoStateEquip", {
            name: "Two-State Equipping (Equipped / Carried)",
            hint: "Clicking the equip icon on the Gear tab switches between Equipped and Carried only. The system's 'Owned' state is renamed to 'Carried'. Items already in the system's own Carried state keep it until clicked. Equipped items put into a container become Carried, and equipping an item takes it out of its container. Requires reload.",
            scope: "world",
            config: true,
            type: Boolean,
            default: false,
            requiresReload: true
        });

        game.settings.register(MODULE_ID, "groupContainerContents", {
            name: "Group Items Under Their Container",
            hint: "Show containers in their own Containers section on the Gear tab, with the items inside each one listed directly under it. When off, items stay in their normal categories and show a container marker instead. (Per user.)",
            scope: "client",
            config: true,
            type: Boolean,
            default: true,
            onChange: () => {
                for (const app of foundry.applications.instances.values()) {
                    if (app instanceof foundry.applications.sheets.ActorSheetV2) app.render();
                }
            }
        });

        game.settings.register(MODULE_ID, "collapsedContainers", {
            scope: "client",
            config: false,
            type: Object,
            default: {}
        });
    }

    static registerHooks() {
        Hooks.on("ready", this.onReady.bind(this));
        Hooks.on("renderActorSheetV2", this.onInitialRender.bind(this));
        Hooks.on("renderItemSheetV2", this.onRenderItemSheet.bind(this));
        Hooks.on("renderItemSheetV2", this.onRenderItemSheetEquip.bind(this));
        Hooks.once("i18nInit", () => this.applyTwoStateLabels());
        Hooks.once("setup", () => {
            this.applyTwoStateLabels();
            this.patchEquipCycle();
            this.patchTokenDrag();
        });
        Hooks.on("preMoveToken", this.onPreMoveToken.bind(this));
        Hooks.on("refreshToken", (token) => this.refreshImmobileIndicator(token));
        Hooks.on("canvasReady", () => this.refreshAllImmobile());
        Hooks.on("updateActor", (actor, changes) => {
            if (!game.settings.get(MODULE_ID, "enableWeightSystem")) return;
            if (!foundry.utils.hasProperty(changes, "system.stats.body")) return;
            this.scheduleInjurySync(actor);
            this.scheduleImmobileRefresh(actor);
        });

        Hooks.once("ready", () => {
            for (const actor of game.actors) this.patchBagStacking(actor);
        });
        Hooks.on("createActor", (actor) => this.patchBagStacking(actor));
        Hooks.on("preCreateItem", this.onPreCreateItem.bind(this));
        Hooks.on("preCreateItem", this.trackBagCopy.bind(this));
        Hooks.on("preDeleteItem", this.trackBagMove.bind(this));
        Hooks.on("preUpdateItem", this.onPreUpdateItemEquip.bind(this));
        Hooks.on("createItem", (item, options, userId) => {
            this.matchBagCopy(item, userId);
            this.cleanupAfterItemCreate(item, userId);
            this.onItemChange(item, null, options);
        });
        Hooks.on("updateItem", (item, changes, options, userId) => {
            this.cleanupAfterItemUpdate(item, changes, userId);
            this.onItemChange(item, changes, options);
        });
        Hooks.on("deleteItem", (item, options, userId) => {
            this.cleanupAfterItemDelete(item, userId);
            this.onItemChange(item, null, options);
        });
    }

    static notify(type, message, { fullOnly = false } = {}) {
        const mode = game.settings.get(MODULE_ID, "popupNotifications");
        if (mode === "full" || (mode === "minimal" && !fullOnly)) ui.notifications[type](message);
        else if (!fullOnly && type !== "info") console[type](`MMuton's Weight System | ${message}`);
    }

    static async migrateNotificationSetting() {
        if (!game.users.activeGM?.isSelf || !game.settings.get(MODULE_ID, "showContainerNotifications")) return;
        await game.settings.set(MODULE_ID, "popupNotifications", "full");
        await game.settings.set(MODULE_ID, "showContainerNotifications", false);
    }

    static twoStateEquipEnabled() {
        try {
            return game.settings.get(MODULE_ID, "twoStateEquip") === true;
        } catch (e) {
            return false;
        }
    }

    static applyTwoStateLabels() {
        if (!this.twoStateEquipEnabled() || this._twoStateLabelsApplied) return;
        const key = "CPR.global.equipState.owned";
        const carried = game.i18n.localize("CPR.global.equipState.carried");
        if (!carried || carried === "CPR.global.equipState.carried") return;
        for (const table of [game.i18n.translations, game.i18n._fallback]) {
            if (!table || typeof table !== "object") continue;
            if (key in table) table[key] = carried;
            foundry.utils.setProperty(table, key, carried);
        }
        this._twoStateLabelsApplied = true;
    }

    static patchEquipCycle() {
        if (!this.twoStateEquipEnabled()) return;
        const Sheet = game.cpr?.apps?.CPRCharacterActorSheet;
        const original = Sheet?.prototype?._cycleEquipState;
        if (typeof original !== "function") {
            console.warn("Weight System: Could not find the system's equip cycle; Two-State Equipping is inactive.");
            return;
        }
        if (original._wsTwoState) return;
        const patched = function (event) {
            const itemId = Sheet._getItemId?.(event) ?? event?.currentTarget?.closest?.("[data-item-id]")?.dataset?.itemId;
            const item = itemId ? this.actor?.items?.get(itemId) : null;
            if (!item || item.system?.equipped !== "owned") return original.call(this, event);
            item.system.equipped = "carried";
            try {
                return original.call(this, event);
            } finally {
                item.system.equipped = "owned";
            }
        };
        patched._wsTwoState = true;
        Sheet.prototype._cycleEquipState = patched;
    }

    static onPreUpdateItemEquip(item, changes) {
        if (!this.twoStateEquipEnabled()) return;
        if (foundry.utils.getProperty(changes, "system.equipped") !== "equipped") return;
        const source = item._source?.system;
        if (!source || !("equipped" in source) || source.equipped === "equipped") return;
        const containerId = item._source?.flags?.[MODULE_ID]?.containedIn ?? item.getFlag(MODULE_ID, "containedIn");
        if (!containerId) return;
        const flagChanges = foundry.utils.getProperty(changes, `flags.${MODULE_ID}`);
        if (flagChanges && ("containedIn" in flagChanges || "-=containedIn" in flagChanges)) return;
        foundry.utils.setProperty(changes, `flags.${MODULE_ID}.-=containedIn`, null);
        const container = item.parent?.items?.get(containerId);
        WeightSystem.notify("info", `${item.name} equipped and taken out of ${container?.name || "container"}`, { fullOnly: true });
    }

    static onRenderItemSheetEquip(app, html) {
        if (!this.twoStateEquipEnabled()) return;
        const select = toElement(html).querySelector('select[name="system.equipped"]');
        if (!select || select.value === "carried") return;
        select.querySelector('option[value="carried"]')?.remove();
    }

    static onReady() {
        this.migrateNotificationSetting();
        if (!game.settings.get(MODULE_ID, "enableWeightSystem")) return;
        console.log("MMuton's Weight System | Ready and enabled");
        this.syncAllOverencumbranceInjuries();
    }

    static readSettings() {
        const multiplier = Number(game.settings.get(MODULE_ID, "equippedWeaponWeight"));
        return {
            equippedMultiplier: Number.isFinite(multiplier) ? multiplier : 1,
            includeUpgradeWeight: game.settings.get(MODULE_ID, "includeUpgradeWeight"),
            excludeOwned: game.settings.get(MODULE_ID, "excludeOwnedItems")
        };
    }

    static isContainer(item) {
        return item?.getFlag(MODULE_ID, "isContainer") === true;
    }

    static isVehicleSheet(app, html) {
        return toElement(html)?.classList.contains("vas-vehicle") || app?.constructor?.name === "VehicleSheet";
    }

    static normalizeIcon(icon) {
        if (!icon) return "fa:box-open";
        return String(icon).includes(":") ? String(icon) : `fa:${icon}`;
    }

    static itemCategory(item) {
        return ITEM_TYPE_TO_CATEGORY[item.type] || item.type;
    }

    static getContainerData(container) {
        const raw = container.getFlag(MODULE_ID, "containerData") || {};
        const containerType = CONTAINER_TYPE_LABELS[raw.containerType] ? raw.containerType : "multi";
        const reductionDefault = containerType === "multi" ? 1 : 0;
        return {
            containerType,
            capacity: Math.max(0, num(raw.capacity, 50)),
            weightReduction: Math.min(1, Math.max(0, num(raw.weightReduction, reductionDefault))),
            allowedTypes: containerType === "multi" ? [...CONTAINER_CATEGORIES] : [containerType],
            icon: this.normalizeIcon(raw.icon)
        };
    }

    static getBaseWeight(item) {
        return Math.max(0, num(item.getFlag(MODULE_ID, "weight")?.value, 0));
    }

    static getQuantity(item) {
        return Math.max(0, num(item.system?.amount, 1));
    }

    static buildContext(actor, { vehicle = false } = {}) {
        const items = actor.items;
        const settings = this.readSettings();

        const parentOf = new Map();
        for (const item of items) {
            const list = item.system?.installedItems?.list;
            if (!Array.isArray(list)) continue;
            for (const id of list) if (!parentOf.has(id)) parentOf.set(id, item.id);
        }
        const actorInstalled = new Set(actor.system?.installedItems?.list ?? []);

        const containers = new Map();
        for (const item of items) {
            if (this.isContainer(item)) {
                containers.set(item.id, { item, data: this.getContainerData(item), contents: [] });
            }
        }

        const ctx = { actor, vehicle, settings, parentOf, actorInstalled, containers, containedIn: new Map(), cache: new Map() };

        for (const item of items) {
            const containerId = item.getFlag(MODULE_ID, "containedIn");
            if (!containerId || containerId === item.id) continue;
            const container = containers.get(containerId);
            if (!container || containers.has(item.id) || this.isInstalledNonAmmo(ctx, item)) continue;
            ctx.containedIn.set(item.id, containerId);
            container.contents.push(item);
        }
        return ctx;
    }

    static isInstalled(ctx, item) {
        return ctx.actorInstalled.has(item.id) || ctx.parentOf.has(item.id);
    }

    static isInstalledNonAmmo(ctx, item) {
        return item.type !== "ammo" && this.isInstalled(ctx, item);
    }

    static computeItem(ctx, item, equippedOverride = null) {
        const cached = equippedOverride ? null : ctx.cache.get(item.id);
        if (cached) return cached;

        const equipped = equippedOverride ?? item.system?.equipped;
        const { settings } = ctx;
        const base = this.getBaseWeight(item);
        const qty = this.getQuantity(item);
        const reasons = [];
        let unit = base;
        let hidden = base <= 0;

        if (NON_PHYSICAL_TYPES.has(item.type)) {
            unit = 0;
            hidden = true;
        } else if (ctx.vehicle) {
            unit = this.applyVehicleRules(ctx, item, base, reasons);
        } else if (settings.excludeOwned && equipped === "owned") {
            unit = 0;
            hidden = true;
        } else if (item.type === "cyberware" && this.isInstalled(ctx, item)) {
            unit = 0;
            reasons.push("Installed (weightless)");
        } else if (item.type === "itemUpgrade" && ctx.parentOf.has(item.id)) {
            const parent = ctx.actor.items.get(ctx.parentOf.get(item.id));
            unit = 0;
            hidden = false;
            reasons.push(settings.includeUpgradeWeight
                ? `Installed in ${parent?.name || "item"} (counted there)`
                : `Installed in ${parent?.name || "item"}`);
        } else if (item.type === "clothing" && equipped === "equipped") {
            unit = 0;
            reasons.push("Worn (weightless)");
        } else {
            if (settings.includeUpgradeWeight) {
                const upgrade = this.getInstalledUpgradeWeight(ctx, item);
                if (upgrade.total !== 0) {
                    unit = Math.max(0, unit + upgrade.total);
                    reasons.push(`${upgrade.total > 0 ? "+" : ""}${fmt(upgrade.total)}u from: ${upgrade.names.join(", ")}`);
                    hidden = false;
                }
            }
            if ((item.type === "weapon" || item.type === "armor") && equipped === "equipped") {
                const m = settings.equippedMultiplier;
                if (m !== 1) {
                    unit = unit * m;
                    reasons.push(`Equipped (${EQUIPPED_LABELS[m] ?? `×${m}`})`);
                }
            }
        }

        const carried = unit * qty;

        const containerId = ctx.containedIn.get(item.id);
        if (containerId) {
            const container = ctx.containers.get(containerId);
            const reduction = container.data.weightReduction;
            if (reduction !== 1) {
                unit = unit * reduction;
                reasons.push(reduction === 0
                    ? `in ${container.item.name} (weightless)`
                    : `in ${container.item.name} (${Math.round(reduction * 100)}% weight)`);
            }
        }

        const result = { base, qty, unit, carried, total: unit * qty, reasons, hidden };
        if (!equippedOverride) ctx.cache.set(item.id, result);
        return result;
    }

    static getInstalledUpgradeWeight(ctx, item) {
        const list = item.system?.installedItems?.list;
        let total = 0;
        const names = [];
        if (!Array.isArray(list)) return { total, names };
        for (const id of list) {
            const installed = ctx.actor.items.get(id);
            if (installed?.type !== "itemUpgrade") continue;
            const upgradeData = installed.getFlag(MODULE_ID, "upgradeData") || {};
            let add = 0;
            if (!upgradeData.weightlessWhenAttached) add += this.getBaseWeight(installed) * this.getQuantity(installed);
            const adjustment = num(upgradeData.additionalWeight, 0);
            add += upgradeData.additionalWeightPercent ? this.getBaseWeight(item) * adjustment / 100 : adjustment;
            if (add !== 0) {
                total += add;
                names.push(upgradeData.additionalWeightPercent && adjustment !== 0
                    ? `${installed.name} (${adjustment > 0 ? "+" : ""}${adjustment}%)`
                    : installed.name);
            }
        }
        return { total, names };
    }

    static applyVehicleRules(ctx, item, base, reasons) {
        if (item.type === "cyberware" && item.getFlag(VAS_ID, "installed")) {
            reasons.push("Installed (weightless)");
            return 0;
        }
        if (item.type === "itemUpgrade" && item.getFlag(VAS_ID, "mounted")) {
            reasons.push("Mounted (weightless)");
            return 0;
        }
        if (item.type === "weapon" && item.getFlag(VAS_ID, "mountedPosition")) {
            const m = ctx.settings.equippedMultiplier;
            if (m !== 1) {
                reasons.push(`Mounted (${EQUIPPED_LABELS[m] ?? `×${m}`})`);
                return base * m;
            }
        }
        return base;
    }

    static containerLoad(ctx, containerId, excludeItemId = null) {
        const container = ctx.containers.get(containerId);
        if (!container) return 0;
        let load = 0;
        for (const item of container.contents) {
            if (item.id !== excludeItemId) load += this.computeItem(ctx, item).carried;
        }
        return load;
    }

    static sumActorWeight(ctx) {
        let total = 0;
        for (const item of ctx.actor.items) total += this.computeItem(ctx, item).total;
        return total;
    }

    static toWeightData(total, max, extra = {}) {
        const percentage = max > 0 ? (total / max) * 100 : (total > 0 ? 999 : 0);
        return {
            current: round1(total),
            max: round1(max),
            percentage: Math.round(percentage),
            status: percentage > 100 ? "overweight" : "normal",
            ...extra
        };
    }

    static async calculateActorWeight(actor, ctx = null) {
        return this.calculateActorWeightSync(actor, ctx);
    }

    static calculateActorWeightSync(actor, ctx = null) {
        ctx ??= this.buildContext(actor);
        return this.toWeightData(this.sumActorWeight(ctx), this.calculateMaxWeight(actor, ctx));
    }

    static calculateMaxWeight(actor, ctx = null) {
        let baseCapacity;
        if (game.settings.get(MODULE_ID, "capacityCalculation") === "custom") {
            baseCapacity = game.settings.get(MODULE_ID, "customCapacity");
        } else {
            const body = actor.system.stats?.body?.value ?? 10;
            baseCapacity = body * game.settings.get(MODULE_ID, "baseWeightMultiplier");
        }
        const capacity = baseCapacity + this.getCapacityBonus(actor, ctx);
        const cap = Number(game.settings.get(MODULE_ID, "maxCarryCapacity")) || 0;
        return cap > 0 ? Math.min(capacity, cap) : capacity;
    }

    static getCapacityBonus(actor, ctx = null) {
        ctx ??= this.buildContext(actor);
        let bonus = 0;
        for (const item of actor.items) {
            if (item.type !== "cyberware" || !this.isInstalled(ctx, item)) continue;
            const value = num(item.getFlag(MODULE_ID, "capacityBonus")?.value, 0);
            if (value > 0) bonus += value;
        }
        return bonus;
    }

    static async calculateVehicleWeight(actor) {
        return this.calculateVehicleWeightSync(actor);
    }

    static calculateVehicleWeightSync(actor, ctx = null) {
        ctx ??= this.buildContext(actor, { vehicle: true });
        const perVehicleCap = actor.getFlag(MODULE_ID, "vehicleCapacity");
        const baseWeight = Number.isFinite(perVehicleCap)
            ? perVehicleCap
            : (game.settings.get(MODULE_ID, "vehicleCargoCapacity") ?? 10);
        const capacityBonus = this.getVehicleCapacityBonus(actor);
        return this.toWeightData(this.sumActorWeight(ctx), baseWeight + capacityBonus, { base: baseWeight, bonus: capacityBonus });
    }

    static getVehicleCapacityBonus(actor) {
        let bonus = 0;
        for (const item of actor.items) {
            const active = (item.type === "cyberware" && item.getFlag(VAS_ID, "installed"))
                || (item.type === "itemUpgrade" && item.getFlag(VAS_ID, "mounted"));
            if (!active) continue;
            const value = num(item.getFlag(MODULE_ID, "capacityBonus")?.value, 0);
            if (value > 0) bonus += value;
        }
        return bonus;
    }

    static getItemWeight(item) {
        if (!item.parent) return this.getBaseWeight(item) * this.getQuantity(item);
        return this.computeItem(this.buildContext(item.parent), item).carried;
    }

    static getContainerContentsWeight(container) {
        if (!container.parent) return 0;
        return this.containerLoad(this.buildContext(container.parent), container.id);
    }

    static async calculateContainerWeight(container, actor) {
        const ctx = this.buildContext(actor);
        const own = this.computeItem(ctx, container).total;
        const entry = ctx.containers.get(container.id);
        if (!entry) return own;
        return own + entry.contents.reduce((sum, item) => sum + this.computeItem(ctx, item).total, 0);
    }

    static getWeightBarColor(percentage) {
        if (percentage >= 69) return "#de453b";
        if (percentage >= 39) return "#fbcc76";
        return "#52606d";
    }

    static getContainerTypeLabel(containerType) {
        return CONTAINER_TYPE_LABELS[containerType] || "Container";
    }

    static renderContainerIcon(iconValue) {
        const [type, name] = this.normalizeIcon(iconValue).split(":");
        const safe = esc(name);
        if (type === "wa") return `<wa-icon name="${safe}"></wa-icon>`;
        return `<i class="fas fa-${safe}"></i>`;
    }

    static canPutInContainer(ctx, item, container) {
        const entry = ctx.containers.get(container.id);
        if (!entry) return { ok: false, reason: `${container.name} is not a container.` };
        if (item.id === container.id) return { ok: false, reason: "An item can't be put inside itself." };
        if (this.isContainer(item)) return { ok: false, reason: "Containers can't be put inside other containers." };
        if (this.isInstalledNonAmmo(ctx, item)) return { ok: false, reason: `${item.name} is installed and can't be stored in a container.` };
        if (!entry.data.allowedTypes.includes(this.itemCategory(item))) {
            return { ok: false, reason: `This ${this.getContainerTypeLabel(entry.data.containerType)} cannot hold ${item.type} items!` };
        }
        const load = this.containerLoad(ctx, container.id, item.id);
        const itemWeight = this.storageWeight(ctx, item);
        if (load + itemWeight > entry.data.capacity + 1e-9) {
            return { ok: false, reason: `Container capacity exceeded! (${fmt(load + itemWeight)}/${fmt(entry.data.capacity)} units)` };
        }
        return { ok: true };
    }

    static getCompatibleContainers(ctx, item) {
        const current = ctx.containedIn.get(item.id);
        const result = [];
        for (const [id, entry] of ctx.containers) {
            if (id === item.id || id === current) continue;
            if (!entry.data.allowedTypes.includes(this.itemCategory(item))) continue;
            if (this.isContainer(item) || this.isInstalledNonAmmo(ctx, item)) continue;
            result.push(entry.item);
        }
        return result.sort((a, b) => a.name.localeCompare(b.name));
    }

    static unequipsWhenStored(item) {
        return this.twoStateEquipEnabled() && item.system?.equipped === "equipped";
    }

    static storageWeight(ctx, item) {
        return this.computeItem(ctx, item, this.unequipsWhenStored(item) ? "owned" : null).carried;
    }

    static async untrackArmor(item) {
        const actor = item.parent;
        if (item.type !== "armor" || !item.system?.isTracked || typeof actor?.updateTrackedArmor !== "function") return;
        let location = null;
        if (item.system.isHeadLocation) location = "head";
        else if (item.system.isBodyLocation) location = "body";
        else if (item.system.isShield) location = "shield";
        if (location) await actor.updateTrackedArmor(location);
    }

    static async putItemInContainer(item, containerId) {
        const actor = item.parent;
        if (!actor) return false;
        const container = actor.items.get(containerId);
        if (!container) {
            WeightSystem.notify("error", "Container not found!");
            return false;
        }

        const ctx = this.buildContext(actor, { vehicle: this.isVehicleSheet(actor.sheet, actor.sheet?.element) });
        const check = this.canPutInContainer(ctx, item, container);
        if (!check.ok) {
            WeightSystem.notify("warn", check.reason);
            return false;
        }

        const unequip = this.unequipsWhenStored(item);
        if (unequip) {
            await this.untrackArmor(item);
            const updates = [{ _id: item.id, "system.equipped": "owned", [`flags.${MODULE_ID}.containedIn`]: containerId }];
            const installed = typeof item.recursiveGetAllInstalledItems === "function" ? item.recursiveGetAllInstalledItems() : [];
            for (const child of installed) {
                if (child?.id && child.system?.equipped !== undefined && child.system.equipped !== "owned") {
                    updates.push({ _id: child.id, "system.equipped": "owned" });
                }
            }
            await actor.updateEmbeddedDocuments("Item", updates);
        } else {
            await item.setFlag(MODULE_ID, "containedIn", containerId);
        }

        const data = ctx.containers.get(containerId).data;
        const action = unequip ? "unequipped and put into" : "put into";
        const weightless = data.containerType !== "multi" && data.weightReduction === 0;
        const suffix = weightless ? ` (${this.getContainerTypeLabel(data.containerType)} - weightless!)` : "";
        WeightSystem.notify("info", `${item.name} ${action} ${container.name}${suffix}`, { fullOnly: true });
        return true;
    }

    static async removeFromContainer(item) {
        const containerId = item.getFlag(MODULE_ID, "containedIn");
        const container = item.parent?.items.get(containerId);
        await item.unsetFlag(MODULE_ID, "containedIn");
        WeightSystem.notify("info", `${item.name} removed from ${container?.name || "container"}`, { fullOnly: true });
    }

    static async showContainerDialog(item) {
        const actor = item.parent;
        if (!actor) return;

        const vehicle = this.isVehicleSheet(actor.sheet, actor.sheet?.element);
        const ctx = this.buildContext(actor, { vehicle });
        const compatible = this.getCompatibleContainers(ctx, item);

        if (compatible.length === 0) {
            WeightSystem.notify("warn", `No compatible containers found for ${item.type} items!`);
            return;
        }

        const containerButtons = compatible.map(container => {
            const data = ctx.containers.get(container.id).data;
            const isWeightless = data.weightReduction === 0;
            const load = this.containerLoad(ctx, container.id);
            return `
                <button type="button" class="ws-dialog-button" data-container-id="${esc(container.id)}">
                    <span class="ws-dialog-icon">${this.renderContainerIcon(data.icon)}</span>
                    <span class="ws-dialog-text">
                        <span class="ws-dialog-name">${esc(container.name)}</span>
                        <span class="ws-dialog-sub">
                            ${esc(this.getContainerTypeLabel(data.containerType))}${isWeightless ? ' - <span class="ws-weightless">Weightless!</span>' : ""} | ${fmt(load)}/${fmt(data.capacity)} units
                        </span>
                    </span>
                </button>`;
        }).join("");

        const content = `
            <div class="ws-dialog-outer">
                <div class="ws-dialog-inner">
                    <h3 class="ws-dialog-title">Select Container for ${esc(item.name)}</h3>
                    <p class="ws-dialog-desc">Moving <strong>${esc(item.name)}</strong> (${esc(item.type)}) into container...</p>
                    ${containerButtons}
                </div>
            </div>`;

        DialogV2.wait({
            classes: ["ws-container-dialog"],
            window: { title: "Put Item in Container" },
            position: { width: 400 },
            content,
            buttons: [{ action: "cancel", label: "Cancel", class: "ws-dialog-button ws-dialog-cancel" }],
            render: (event, dialog) => {
                for (const button of dialog.element.querySelectorAll(".ws-dialog-button[data-container-id]")) {
                    button.addEventListener("click", async () => {
                        dialog.close();
                        await this.putItemInContainer(item, button.dataset.containerId);
                    });
                }
            }
        });
    }

    static closeContextMenu() {
        this.contextMenu?.controller.abort();
        this.contextMenu?.element.remove();
        this.contextMenu = null;
    }

    static contextMenu = null;
    static boundRows = new WeakSet();

    static bindContextMenu(rows, actor) {
        for (const row of rows) {
            if (this.boundRows.has(row)) continue;
            this.boundRows.add(row);
            row.addEventListener("contextmenu", (event) => this.onRowContextMenu(event, row, actor));
        }
    }

    static onRowContextMenu(event, row, actor) {
        if (event.target.closest("li.item, .item") !== row) return;
        const item = actor.items.get(row.dataset.itemId);
        if (!item?.isOwner) return;

        const vehicle = this.isVehicleSheet(actor.sheet, actor.sheet?.element);
        const ctx = this.buildContext(actor, { vehicle });
        const menuItems = [];
        if (this.getCompatibleContainers(ctx, item).length > 0) {
            menuItems.push({
                icon: "fa-box",
                name: ctx.containedIn.has(item.id) ? "Move to Another Container" : "Put in Container",
                callback: () => this.showContainerDialog(item)
            });
        }
        if (ctx.containedIn.has(item.id)) {
            menuItems.push({ icon: "fa-box-open", name: "Remove from Container", callback: () => this.removeFromContainer(item) });
        }
        if (menuItems.length === 0) return;

        event.preventDefault();
        event.stopPropagation();
        this.closeContextMenu();

        const element = createElement(`<div class="weight-system-context-menu">${menuItems.map((m, i) =>
            `<div class="menu-item" data-index="${i}"><i class="fas ${m.icon}"></i> ${esc(m.name)}</div>`).join("")}</div>`);
        element.style.left = `${event.clientX}px`;
        element.style.top = `${event.clientY}px`;
        document.body.append(element);

        for (const entry of element.querySelectorAll(".menu-item")) {
            entry.addEventListener("click", () => {
                this.closeContextMenu();
                menuItems[Number(entry.dataset.index)]?.callback();
            });
        }

        const controller = new AbortController();
        const { signal } = controller;
        this.contextMenu = { element, controller };
        document.addEventListener("mousedown", (e) => { if (!element.contains(e.target)) this.closeContextMenu(); }, { signal, capture: true });
        document.addEventListener("keydown", (e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            this.closeContextMenu();
        }, { signal, capture: true });
        document.addEventListener("wheel", () => this.closeContextMenu(), { signal, capture: true, passive: true });
    }

    static addItemContextMenus(app, html) {
        if (!game.settings.get(MODULE_ID, "enableWeightSystem")) return;
        const gearTab = findTab(html, "gear");
        if (gearTab) this.bindContextMenu(gearTab.querySelectorAll("li.item[data-item-id]"), app.actor);
    }

    static addVehicleItemContextMenus(app, html, actor) {
        const cargoTab = findTab(html, "cargo");
        if (cargoTab) this.bindContextMenu(cargoTab.querySelectorAll(".item[data-item-id]"), actor);
    }

    static async onInitialRender(app, html, data, options) {
        if (!game.settings.get(MODULE_ID, "enableWeightSystem")) return;
        const actor = app.actor;
        if (!actor) return;

        if (this.isVehicleSheet(app, html)) {
            await this.onRenderVehicleSheet(app, html, data);
            return;
        }
        if (actor.type === "container") {
            this.applyContainedMarkers(html, actor);
            return;
        }
        if (actor.type !== "character") return;

        const gearTab = findTab(html, "gear");
        if (!gearTab) return;

        const ctx = this.buildContext(actor);
        const weightData = this.calculateActorWeightSync(actor, ctx);

        this.renderWeightDisplay(gearTab, actor, weightData);
        if (game.settings.get(MODULE_ID, "groupContainerContents")) this.buildContainersSection(gearTab, ctx);
        this.applyInlineWeights(gearTab, ctx);
        this.applyContainerIndicators(gearTab, ctx);
        this.bindContainerDragDrop(gearTab, actor, app);
        this.addItemContextMenus(app, html);
        this.keepGearScroll(app, gearTab, options);
        this.maybeNotifyOverweight(actor, weightData);
    }

    static gearScroll = new WeakMap();

    static keepGearScroll(app, gearTab, options) {
        const list = gearTab.querySelector(".gear-tab-data");
        if (!list) return;
        if (options?.isFirstRender) this.gearScroll.delete(app);
        const saved = this.gearScroll.get(app);
        if (saved?.list === list) return;
        if (saved) list.scrollTop = saved.top;
        const state = { list, top: saved?.top ?? 0 };
        this.gearScroll.set(app, state);
        list.addEventListener("scroll", () => {
            if (list.offsetParent) state.top = list.scrollTop;
        }, { passive: true });
    }

    static async addWeightDisplay(app, html) {
        const gearTab = findTab(html, "gear");
        if (gearTab) this.renderWeightDisplay(gearTab, app.actor, this.calculateActorWeightSync(app.actor));
    }

    static renderWeightDisplay(gearTab, actor, weightData) {
        let container = gearTab.querySelector(".weight-system-container");
        if (!container) {
            const syncButton = game.settings.get(MODULE_ID, "showSyncButton")
                ? '<button type="button" class="weight-recalculate-btn" data-tooltip="Sync weights from compendiums and Items Directory"><i class="fa-solid fa-rotate"></i></button>'
                : "";
            container = createElement(`
                <div class="weight-system-container">
                    <div class="weight-display">
                        <strong>Capacity:</strong>
                        <div class="weight-bar"><div class="weight-fill"></div></div>
                        <span class="ws-capacity-text"></span>
                        <span class="ws-overweight-warning"><i class="fas fa-triangle-exclamation"></i> OVERWEIGHT!</span>
                        ${syncButton}
                    </div>
                </div>`);
            gearTab.prepend(container);
            container.querySelector(".weight-recalculate-btn")?.addEventListener("click", () => this.recalculateWeightsFromDirectory(actor));
        }

        container.querySelector(".weight-display").classList.toggle("overweight", weightData.status === "overweight");
        container.querySelector(".ws-capacity-text").textContent = `${weightData.current}/${weightData.max} units`;
        this.fillWeightBar(container, weightData);
    }

    static fillWeightBar(container, weightData) {
        const fill = container.querySelector(".weight-fill");
        fill.style.width = `${Math.min(weightData.percentage, 100)}%`;
        fill.style.background = this.getWeightBarColor(weightData.percentage);
    }

    static maybeNotifyOverweight(actor, weightData) {
        if (weightData.status !== "overweight") {
            this.notificationCooldowns.delete(actor.id);
            return;
        }
        const last = this.notificationCooldowns.get(actor.id);
        if (last && Date.now() - last < 30000) return;
        WeightSystem.notify("warn", `${actor.name} is carrying too much weight! (${weightData.current}/${weightData.max} units)`, { fullOnly: true });
        this.notificationCooldowns.set(actor.id, Date.now());
    }

    static injuryPending = new Set();
    static injuryMissingWarned = new Set();

    static overencumbranceInjuryEnabled() {
        try {
            return game.settings.get(MODULE_ID, "enableWeightSystem")
                && game.settings.get(MODULE_ID, "overencumbranceInjury") === true;
        } catch (e) {
            return false;
        }
    }

    static isInjuryResponsibleUser(actor) {
        const activeGM = game.users.activeGM;
        if (activeGM) return activeGM.isSelf;
        const owner = game.users
            .filter(u => u.active && actor.testUserPermission(u, "OWNER"))
            .sort((a, b) => a.id.localeCompare(b.id))[0];
        return owner?.isSelf ?? false;
    }

    static findOverencumbranceInjurySource() {
        const name = String(game.settings.get(MODULE_ID, "overencumbranceInjuryName") ?? "").trim();
        if (!name) return null;
        const lower = name.toLowerCase();
        const matches = game.items.filter(i => i.name?.trim().toLowerCase() === lower);
        return matches.find(i => i.type === "criticalInjury") ?? matches[0] ?? null;
    }

    static async syncOverencumbranceInjury(actor, { replace = false } = {}) {
        if (!actor || actor.documentName !== "Actor" || actor.type !== "character") return;
        if (actor.flags["item-piles"]?.data?.enabled) return;
        if (!this.isInjuryResponsibleUser(actor)) return;
        if (this.injuryPending.has(actor.uuid)) return;

        this.injuryPending.add(actor.uuid);
        try {
            const existing = actor.items.filter(i => i.getFlag(MODULE_ID, "overencumbranceInjury"));
            const enabled = this.overencumbranceInjuryEnabled();
            const overweight = enabled && this.calculateActorWeightSync(actor).status === "overweight";
            const source = overweight ? this.findOverencumbranceInjurySource() : null;

            const stale = existing.filter(i => !overweight || replace || (source && i.name !== source.name));
            if (stale.length) await actor.deleteEmbeddedDocuments("Item", stale.map(i => i.id));
            if (!overweight) return;

            if (!source) {
                const name = game.settings.get(MODULE_ID, "overencumbranceInjuryName");
                const key = String(name ?? "");
                if (game.user.isGM && !this.injuryMissingWarned.has(key)) {
                    this.injuryMissingWarned.add(key);
                    WeightSystem.notify("warn", key.trim()
                        ? `Weight System: No item named "${key.trim()}" found in the Items sidebar, so no over-encumbrance injury was added.`
                        : "Weight System: 'Add Critical Injury upon Over-encumbrance' is on, but no injury name is set.");
                }
                return;
            }

            const stillHas = existing.some(i => !stale.includes(i));
            const manualCopy = actor.items.some(i => !i.getFlag(MODULE_ID, "overencumbranceInjury")
                && i.type === source.type && i.name === source.name);
            if (stillHas || manualCopy) return;

            const data = source.toObject();
            delete data._id;
            delete data.folder;
            delete data.sort;
            delete data.ownership;
            foundry.utils.setProperty(data, `flags.${MODULE_ID}.overencumbranceInjury`, true);
            foundry.utils.setProperty(data, "_stats.duplicateSource", source.uuid);
            await actor.createEmbeddedDocuments("Item", [data]);
            WeightSystem.notify("warn", `${actor.name} is over-encumbered and gained the injury "${source.name}".`, { fullOnly: true });
        } catch (e) {
            console.warn("Weight System: Could not update over-encumbrance injury", e);
        } finally {
            this.injuryPending.delete(actor.uuid);
        }
    }

    static scheduleInjurySync(actor) {
        if (!actor || actor.type !== "character") return;
        const hasFlagged = actor.items.some(i => i.getFlag(MODULE_ID, "overencumbranceInjury"));
        if (!this.overencumbranceInjuryEnabled() && !hasFlagged) return;
        const key = `injury:${actor.uuid}`;
        clearTimeout(this.updateTimeouts.get(key));
        this.updateTimeouts.set(key, setTimeout(() => {
            this.updateTimeouts.delete(key);
            this.syncOverencumbranceInjury(actor);
        }, 250));
    }

    static async syncAllOverencumbranceInjuries({ replace = false } = {}) {
        if (!game.ready) return;
        for (const actor of game.actors) {
            if (actor.type === "character") await this.syncOverencumbranceInjury(actor, { replace });
        }
        for (const token of canvas?.scene?.tokens ?? []) {
            if (!token.actorLink && token.actor?.type === "character") {
                await this.syncOverencumbranceInjury(token.actor, { replace });
            }
        }
    }


    static immobileCache = new Map();
    static IMMOBILE_ICON_KEY = "_wsImmobileIcon";
    static lastImmobileWarning = 0;

    static immobilizeEnabled() {
        try {
            return game.settings.get(MODULE_ID, "enableWeightSystem")
                && game.settings.get(MODULE_ID, "immobilizeAtDoubleCapacity") === true;
        } catch (e) {
            return false;
        }
    }

    static computeImmobile(actor) {
        if (!actor || actor.type !== "character" || !this.immobilizeEnabled()) return null;
        if (actor.flags["item-piles"]?.data?.enabled) return null;
        const weight = this.calculateActorWeightSync(actor);
        const limit = weight.max * 2;
        const immobile = limit > 0 ? weight.current >= limit : weight.current > 0;
        return immobile ? { current: weight.current, limit: Math.round(limit * 10) / 10 } : null;
    }

    static isImmobile(tokenDoc) {
        const actor = tokenDoc?.actor;
        if (!actor) return null;
        const state = this.computeImmobile(actor);
        this.immobileCache.set(actor.uuid, !!state);
        return state;
    }

    static immobileCanBypass(user = game.user) {
        return !!user?.isGM;
    }

    static warnImmobile(tokenDoc, state) {
        const now = Date.now();
        if (now - this.lastImmobileWarning < 1500) return;
        this.lastImmobileWarning = now;
        const name = tokenDoc?.name ?? tokenDoc?.actor?.name ?? "This character";
        WeightSystem.notify("warn", `${name} is carrying too much to move (${state.current}/${state.limit} units).`);
    }

    static canStartDrag(token, user, notify) {
        if (!this.immobilizeEnabled() || this.immobileCanBypass(user)) return true;
        const state = this.isImmobile(token.document);
        if (!state) return true;
        if (notify) this.warnImmobile(token.document, state);
        return false;
    }

    static patchTokenDrag() {
        const check = (token, user, options) => this.canStartDrag(token, user, options?.notify !== false);
        if (game.modules.get("lib-wrapper")?.active && typeof libWrapper !== "undefined") {
            libWrapper.register(MODULE_ID, "foundry.canvas.placeables.Token.prototype._canDragLeftStart", function (wrapped, user, event, options) {
                return check(this, user, options) && wrapped(user, event, options);
            }, "MIXED");
            return;
        }
        const proto = foundry.canvas.placeables.Token.prototype;
        const original = proto._canDragLeftStart;
        proto._canDragLeftStart = function (user, event, options) {
            return check(this, user, options) && original.call(this, user, event, options);
        };
    }

    static onPreMoveToken(tokenDoc, movement) {
        const { origin, destination } = movement;
        if (origin.x === destination.x && origin.y === destination.y) return;
        if (!this.immobilizeEnabled() || this.immobileCanBypass()) return;
        const state = this.isImmobile(tokenDoc);
        if (!state) return;
        this.warnImmobile(tokenDoc, state);
        return false;
    }

    static createImmobileGraphic() {
        const badge = new PIXI.Container();
        const disc = new PIXI.Graphics();
        disc.beginFill(0x000000, 0.65).drawCircle(12, 12, 12).endFill();
        const glyph = "\uf5cd";
        const icon = new PIXI.Text(glyph, { fontFamily: "Font Awesome 6 Pro", fontWeight: "900", fontSize: 56, fill: 0xffffff, padding: 8 });
        icon.anchor.set(0.5);
        icon.position.set(12, 12);
        icon.scale.set(13 / 56);
        badge.addChild(disc, icon);
        badge.eventMode = "none";
        document.fonts.load('900 56px "Font Awesome 6 Pro"', glyph).then(() => {
            if (!icon.destroyed) icon.updateText(false);
        });
        return badge;
    }

    static refreshImmobileIndicator(token) {
        if (!token || token.destroyed) return;
        const actor = token.document?.actor;
        let show = false;
        if (actor && this.immobilizeEnabled()) {
            if (!this.immobileCache.has(actor.uuid)) this.immobileCache.set(actor.uuid, !!this.computeImmobile(actor));
            show = this.immobileCache.get(actor.uuid);
        }
        let icon = token[this.IMMOBILE_ICON_KEY];
        if (!show) {
            if (icon && !icon.destroyed) icon.visible = false;
            return;
        }
        if (!icon || icon.destroyed) icon = token[this.IMMOBILE_ICON_KEY] = token.addChild(this.createImmobileGraphic());
        const size = Math.max(14, Math.min(token.w, token.h) * 0.22);
        icon.scale.set(size / 24);
        icon.position.set(2, 2);
        icon.visible = true;
    }

    static refreshActorTokens(actor) {
        if (!canvas?.ready) return;
        for (const token of canvas.tokens.placeables) {
            if (token.document?.actor === actor || token.document?.actorId === actor.id) this.refreshImmobileIndicator(token);
        }
    }

    static scheduleImmobileRefresh(actor) {
        if (!actor || actor.type !== "character") return;
        if (!this.immobilizeEnabled() && !this.immobileCache.get(actor.uuid)) return;
        const key = `immobile:${actor.uuid}`;
        clearTimeout(this.updateTimeouts.get(key));
        this.updateTimeouts.set(key, setTimeout(() => {
            this.updateTimeouts.delete(key);
            const was = this.immobileCache.get(actor.uuid) === true;
            const state = this.computeImmobile(actor);
            this.immobileCache.set(actor.uuid, !!state);
            this.refreshActorTokens(actor);
            if (state && !was && actor.isOwner && !game.user.isGM) {
                WeightSystem.notify("warn", `${actor.name} is carrying too much to move (${state.current}/${state.limit} units).`, { fullOnly: true });
            }
        }, 250));
    }

    static refreshAllImmobile() {
        this.immobileCache.clear();
        if (!canvas?.ready) return;
        for (const token of canvas.tokens.placeables) this.refreshImmobileIndicator(token);
    }

    static onCapacityRulesChanged() {
        this.refreshAllImmobile();
        this.syncAllOverencumbranceInjuries();
        for (const app of foundry.applications.instances.values()) {
            if (app instanceof foundry.applications.sheets.ActorSheetV2 && app.actor?.type === "character") app.render();
        }
    }

    static getCollapsedState() {
        try {
            return foundry.utils.deepClone(game.settings.get(MODULE_ID, "collapsedContainers") || {});
        } catch (e) {
            return {};
        }
    }

    static isCollapsed(key) {
        return this.getCollapsedState()[key] === true;
    }

    static setCollapsed(key, value) {
        const state = this.getCollapsedState();
        if (value) state[key] = true;
        else delete state[key];
        game.settings.set(MODULE_ID, "collapsedContainers", state);
    }

    static buildContainersSection(gearTab, ctx) {
        gearTab.querySelector(".ws-containers-section")?.remove();
        if (ctx.containers.size === 0) return;

        const rootList = gearTab.querySelector(".gear-tab-data > ol.items-list");
        if (!rootList) return;

        const topLevelRow = (id) => rootList.querySelector(`:scope > .collapsible > ol.items-list > li.item[data-item-id="${id}"]`);
        const actorKey = ctx.actor.uuid;
        const sectionCollapsed = this.isCollapsed(`${actorKey}|section`);
        const loc = (key, fallback) => {
            const text = game.i18n.localize(key);
            return text === key ? fallback : text;
        };

        const section = createElement(`
            <div class="collapsible ws-containers-section">
                <li class="items-header flexrow">
                    <span class="item-name gear-name gear-section-header text-nowrap ws-section-toggle" data-tooltip="Show/hide containers">
                        Containers
                        <i class="fas ${sectionCollapsed ? "fa-plus" : "fa-minus"} ws-section-icon"></i>
                    </span>
                    <span class="item-detail gear-amount gear-section-header text-nowrap">${esc(loc("CPR.global.generic.amount", "Amount"))}</span>
                    <span class="item-detail gear-data gear-section-header text-nowrap">${esc(loc("CPR.characterSheet.rightPane.data", "Data"))}</span>
                    <span class="item-detail gear-actions gear-section-header text-nowrap">${esc(loc("CPR.global.generic.actions", "Actions"))}</span>
                </li>
                <ol class="items-list ws-containers-list"></ol>
            </div>`);
        const list = section.querySelector(".ws-containers-list");

        const containers = [...ctx.containers.values()].sort((a, b) => a.item.name.localeCompare(b.item.name));
        let moved = 0;
        for (const entry of containers) {
            const row = topLevelRow(entry.item.id);
            if (!row) continue;
            const contentsCollapsed = this.isCollapsed(`${actorKey}|${entry.item.id}`);
            row.classList.remove("hide");
            row.classList.add("ws-container-row");
            row.classList.toggle("ws-hidden", sectionCollapsed);
            row.dataset.wsContainer = entry.item.id;
            list.append(row);
            moved++;

            const contents = [...entry.contents].sort((a, b) => a.name.localeCompare(b.name));
            for (const item of contents) {
                const contentRow = topLevelRow(item.id);
                if (!contentRow) continue;
                contentRow.classList.remove("hide");
                contentRow.classList.add("ws-contained");
                contentRow.classList.toggle("ws-hidden", sectionCollapsed || contentsCollapsed);
                contentRow.dataset.wsIn = entry.item.id;
                list.append(contentRow);
            }
        }
        if (moved === 0) return;

        const gearCategory = rootList.querySelector("#gearTab-gear")?.closest(".gear-tab-data > ol.items-list > div.collapsible");
        if (gearCategory) gearCategory.before(section);
        else rootList.prepend(section);

        section.querySelector(".ws-section-toggle").addEventListener("click", () => {
            const collapse = !this.isCollapsed(`${actorKey}|section`);
            this.setCollapsed(`${actorKey}|section`, collapse);
            const icon = section.querySelector(".ws-section-icon");
            icon.classList.toggle("fa-plus", collapse);
            icon.classList.toggle("fa-minus", !collapse);
            for (const row of list.children) {
                const parentId = row.dataset.wsIn;
                row.classList.toggle("ws-hidden", collapse || (!!parentId && this.isCollapsed(`${actorKey}|${parentId}`)));
            }
        });
    }

    static weightLabelHtml(result, extraClass = "") {
        let colorClass = "";
        if (result.unit < result.base) colorClass = "ws-lighter";
        else if (result.unit > result.base) colorClass = "ws-heavier";
        const modified = result.reasons.length > 0;
        const tooltip = modified ? ` data-tooltip="${esc(`${result.reasons.join(", then ")} - Base: ${fmt(result.base)}u`)}"` : "";
        return `<span class="weight-inline-display ${colorClass} ${extraClass}${modified ? " ws-modified" : ""}"${tooltip}>${fmt(result.total)}u</span>`;
    }

    static applyInlineWeights(gearTab, ctx) {
        gearTab.querySelectorAll(".weight-inline-display").forEach(el => el.remove());
        for (const row of gearTab.querySelectorAll("ol.items-list > li.item[data-item-id]")) {
            const item = ctx.actor.items.get(row.dataset.itemId);
            if (!item) continue;
            const result = this.computeItem(ctx, item);
            if (result.hidden) continue;
            const target = childMatching(row, ".item-detail.gear-data");
            if (target) target.prepend(createElement(this.weightLabelHtml(result)), " ");
            else childMatching(row, ".item-name")?.append(createElement(this.weightLabelHtml(result, "ws-in-name")));
        }
    }

    static addInlineWeights(html, actor) {
        const gearTab = findTab(html, "gear");
        if (gearTab) this.applyInlineWeights(gearTab, this.buildContext(actor));
    }

    static applyContainerIndicators(gearTab, ctx) {
        gearTab.querySelectorAll("[data-weight-system-indicator]").forEach(el => el.remove());
        const actorKey = ctx.actor.uuid;
        const findRow = (id) => gearTab.querySelector(`ol.items-list > li.item[data-item-id="${id}"]`);

        for (const [id, entry] of ctx.containers) {
            const row = findRow(id);
            if (!row) continue;
            row.dataset.wsContainer = id;
            const { data } = entry;
            const load = this.containerLoad(ctx, id);
            const percentage = data.capacity > 0 ? Math.min((load / data.capacity) * 100, 100) : (load > 0 ? 100 : 0);
            const isWeightless = data.weightReduction === 0;
            const names = entry.contents.map(i => i.name).join(", ");
            const tooltip = `${this.getContainerTypeLabel(data.containerType)}: ${fmt(load)}/${fmt(data.capacity)} units (${entry.contents.length} items)`
                + `${isWeightless ? " - Weightless!" : ""}${entry.contents.length ? `<br>Contains: ${esc(names)}` : "<br>Empty"}`;
            const nameCell = childMatching(row, ".item-name");

            if (entry.contents.length && row.classList.contains("ws-container-row")) {
                const collapsed = this.isCollapsed(`${actorKey}|${id}`);
                const toggle = createElement(
                    `<span class="ws-container-toggle" data-weight-system-indicator="true">`
                    + `<a class="ws-toggle-contents" data-tooltip="Show/hide contents"><i class="fas fa-chevron-${collapsed ? "right" : "down"}"></i></a></span>`);
                nameCell?.append(toggle);
                toggle.querySelector(".ws-toggle-contents").addEventListener("click", (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const collapse = !this.isCollapsed(`${actorKey}|${id}`);
                    this.setCollapsed(`${actorKey}|${id}`, collapse);
                    const icon = event.currentTarget.querySelector("i");
                    icon.classList.toggle("fa-chevron-right", collapse);
                    icon.classList.toggle("fa-chevron-down", !collapse);
                    for (const sibling of row.parentElement.children) {
                        if (sibling.dataset.wsIn === id) sibling.classList.toggle("ws-hidden", collapse);
                    }
                });
            }

            const bar = createElement(`<span class="ws-container-indicator ws-in-data" data-weight-system-indicator="true">`
                + `<span class="ws-container-bar" data-tooltip="${esc(tooltip)}">`
                + `<span class="ws-container-fill" style="width: ${percentage}%; background: ${this.getWeightBarColor(percentage)};"></span>`
                + `</span></span>`);
            const dataCell = childMatching(row, ".item-detail.gear-data");
            const weightLabel = childMatching(dataCell, ".weight-inline-display");
            if (weightLabel) weightLabel.after(bar);
            else if (dataCell) dataCell.prepend(bar);
            else nameCell?.append(bar);
        }

        for (const [itemId, containerId] of ctx.containedIn) {
            const row = findRow(itemId);
            if (!row) continue;
            const entry = ctx.containers.get(containerId);
            const isWeightless = entry.data.weightReduction === 0;
            const grouped = !!row.closest(".ws-containers-section");
            row.classList.add("ws-contained");
            row.classList.toggle("ws-grouped", grouped);
            row.dataset.wsIn = containerId;
            childMatching(row, ".item-name")?.prepend(createElement(
                `<span class="ws-contained-marker" data-weight-system-indicator="true" data-tooltip="${esc(`In container: ${entry.item.name}${isWeightless ? " (Weightless)" : ""}`)}">`
                + `<span aria-hidden="true">↳</span>${grouped ? "" : this.renderContainerIcon(entry.data.icon)}</span>`));
        }
    }

    static applyContainedMarkers(html, actor) {
        const ctx = this.buildContext(actor);
        for (const [itemId, containerId] of ctx.containedIn) {
            const row = toElement(html)?.querySelector(`.right-content li.item[data-item-id="${itemId}"]`);
            if (!row || row.querySelector(".ws-contained-marker")) continue;
            const entry = ctx.containers.get(containerId);
            row.classList.add("ws-contained");
            childMatching(row, ".item-name")?.prepend(createElement(
                `<span class="ws-contained-marker" data-weight-system-indicator="true" data-tooltip="${esc(`In container: ${entry.item.name}`)}">`
                + `<span aria-hidden="true">↳</span>${this.renderContainerIcon(entry.data.icon)}</span>`));
        }
    }

    static addItemContainerIndicators(html, actor) {
        const gearTab = findTab(html, "gear");
        if (gearTab) this.applyContainerIndicators(gearTab, this.buildContext(actor));
    }

    static getDraggedOwnItem(event, actor) {
        let data;
        try {
            data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
        } catch (e) {
            return null;
        }
        if (data?.type !== "Item" || !data.uuid) return null;
        const item = fromUuidSync(data.uuid);
        if (!item || item.parent?.uuid !== actor.uuid) return null;
        return item;
    }

    static bindContainerDragDrop(gearTab, actor, app) {
        if (!app.isEditable || this.boundTabs.has(gearTab)) return;
        this.boundTabs.add(gearTab);
        const targetSelector = "li.item[data-ws-container], li.item[data-ws-in]";

        const drag = this.activeDrag;
        if (drag && drag.actor === actor && !drag.gearTab.isConnected) {
            const item = actor.items.get(drag.itemId);
            this.clearDragHighlight();
            if (item) this.startDragHighlight(gearTab, actor, item);
        }

        gearTab.addEventListener("dragstart", (event) => {
            const row = event.target.closest?.("li.item[data-item-id]");
            const item = row && actor.items.get(row.dataset.itemId);
            this.clearDragHighlight();
            if (item) this.startDragHighlight(gearTab, actor, item);
        }, { capture: true });

        gearTab.addEventListener("dragover", (event) => {
            const row = event.target.closest?.(targetSelector) ?? null;
            if (row) event.preventDefault();
            this.updateDragHover(gearTab, row);
        });

        gearTab.addEventListener("dragleave", (event) => {
            if (!gearTab.contains(event.relatedTarget)) this.updateDragHover(gearTab, null);
        });

        gearTab.addEventListener("drop", async (event) => {
            this.clearDragHighlight();
            const item = this.getDraggedOwnItem(event, actor);
            if (!item) return;

            const row = event.target.closest?.(targetSelector);
            if (row) {
                event.preventDefault();
                event.stopPropagation();
                const containerId = row.dataset.wsContainer || row.dataset.wsIn;
                if (!containerId || item.id === containerId) return;
                if (item.getFlag(MODULE_ID, "containedIn") === containerId && this.isContainer(actor.items.get(containerId))) return;
                await this.putItemInContainer(item, containerId);
                return;
            }

            const ctx = this.buildContext(actor);
            if (!ctx.containedIn.has(item.id)) return;
            event.preventDefault();
            event.stopPropagation();
            await this.removeFromContainer(item);
        });
    }

    static activeDrag = null;
    static boundTabs = new WeakSet();

    static startDragHighlight(gearTab, actor, item) {
        const ctx = this.buildContext(actor);
        const currentContainer = ctx.containedIn.get(item.id);
        const states = new Map();
        for (const [id, entry] of ctx.containers) {
            if (id === item.id || id === currentContainer) continue;
            const state = this.canPutInContainer(ctx, item, entry.item).ok ? "ok" : "bad";
            states.set(id, state);
            gearTab.querySelectorAll(`li.item[data-ws-container="${id}"]`)
                .forEach(row => row.classList.add(state === "ok" ? "ws-drag-ok" : "ws-drag-bad"));
        }
        this.activeDrag = { gearTab, actor, itemId: item.id, states, hoverId: null };

        const end = () => this.clearDragHighlight();
        document.addEventListener("dragend", end, { capture: true, once: true });
        document.addEventListener("drop", end, { capture: true, once: true });
        this.activeDrag.cleanup = () => {
            document.removeEventListener("dragend", end, { capture: true });
            document.removeEventListener("drop", end, { capture: true });
        };
    }

    static updateDragHover(gearTab, row) {
        const drag = this.activeDrag;
        if (!drag || drag.gearTab !== gearTab) return;
        const containerId = row ? (row.dataset.wsContainer || row.dataset.wsIn) : null;
        const hoverId = containerId && drag.states.has(containerId) ? containerId : null;
        if (hoverId === drag.hoverId && (!row || row === drag.hoverRow)) return;

        gearTab.querySelectorAll(".ws-drag-over").forEach(el => el.classList.remove("ws-drag-over", "ws-drag-over-bad"));
        drag.hoverId = hoverId;
        drag.hoverRow = row;
        if (!hoverId) return;

        const classes = drag.states.get(hoverId) === "ok" ? ["ws-drag-over"] : ["ws-drag-over", "ws-drag-over-bad"];
        gearTab.querySelectorAll(`li.item[data-ws-container="${hoverId}"]`).forEach(el => el.classList.add(...classes));
        if (!row.dataset.wsContainer) row.classList.add(...classes);
    }

    static clearDragHighlight() {
        const drag = this.activeDrag;
        if (!drag) return;
        drag.cleanup?.();
        drag.gearTab.querySelectorAll(".ws-drag-ok, .ws-drag-bad, .ws-drag-over")
            .forEach(el => el.classList.remove("ws-drag-ok", "ws-drag-bad", "ws-drag-over", "ws-drag-over-bad"));
        this.activeDrag = null;
    }

    static scheduleWeightUpdate(actor, { fullRender = false } = {}) {
        const key = actor.uuid;
        const existing = this.updateTimeouts.get(key);
        if (existing) clearTimeout(existing.timer);
        const needsFull = fullRender || existing?.fullRender || false;

        const timer = setTimeout(async () => {
            this.updateTimeouts.delete(key);
            const sheet = actor.sheet;
            if (!sheet?.rendered) return;
            if (needsFull) {
                sheet.render();
                return;
            }
            if (this.isVehicleSheet(sheet, sheet.element)) {
                await this.updateVehicleWeightDisplayOnly(actor, sheet.element);
            } else {
                await this.updateWeightDisplayOnly(actor, sheet.element);
            }
        }, 50);
        this.updateTimeouts.set(key, { timer, fullRender: needsFull });
    }

    static async updateWeightDisplayOnly(actor, html) {
        if (actor.type !== "character") return;
        const gearTab = findTab(html, "gear");
        if (!gearTab?.querySelector(".weight-system-container")) return;
        const ctx = this.buildContext(actor);
        const weightData = this.calculateActorWeightSync(actor, ctx);
        this.renderWeightDisplay(gearTab, actor, weightData);
        this.applyInlineWeights(gearTab, ctx);
        this.applyContainerIndicators(gearTab, ctx);
        this.maybeNotifyOverweight(actor, weightData);
    }

    static async onRenderVehicleSheet(app, html, data) {
        if (!game.settings.get(MODULE_ID, "enableWeightSystem")) return;
        const actor = app.actor;
        if (!actor) return;
        const ctx = this.buildContext(actor, { vehicle: true });
        this.renderVehicleWeightDisplay(html, actor, this.calculateVehicleWeightSync(actor, ctx));
        this.applyVehicleDecorations(html, ctx);
        this.addVehicleItemContextMenus(app, html, actor);
    }

    static async addVehicleWeightDisplay(app, html, actor) {
        this.renderVehicleWeightDisplay(html, actor, this.calculateVehicleWeightSync(actor));
    }

    static renderVehicleWeightDisplay(html, actor, weightData) {
        const cargoTab = findTab(html, "cargo");
        if (!cargoTab) return;

        let container = cargoTab.querySelector(".weight-system-container.vehicle-weight");
        if (!container) {
            container = createElement(`
                <div class="weight-system-container vehicle-weight">
                    <div class="ws-display-row">
                        <span><strong>Cargo Capacity:</strong></span>
                        <span class="vehicle-weight-text"></span>
                    </div>
                    <div class="weight-bar"><div class="weight-fill"></div></div>
                    <div class="ws-overweight-warning"><i class="fas fa-triangle-exclamation"></i> OVERLOADED!</div>
                </div>`);
            const header = cargoTab.querySelector(".items-header");
            if (header) header.after(container);
            else cargoTab.prepend(container);
        }

        container.classList.toggle("overweight", weightData.status === "overweight");
        container.querySelector(".vehicle-weight-text").innerHTML = this._vehicleCapText(weightData);
        this.fillWeightBar(container, weightData);
        this._bindVehicleCapEdit(actor, container);
    }

    static _vehicleCapText(weightData) {
        const valAttrs = game.user.isGM
            ? 'data-editable="1" data-tooltip="Click to edit cargo capacity"'
            : "";
        return `${weightData.current}/<span class="vehicle-cap-value${game.user.isGM ? " ws-editable" : ""}" ${valAttrs} data-base="${esc(weightData.base)}">${weightData.max}</span> units`;
    }

    static _bindVehicleCapEdit(actor, container) {
        if (!game.user.isGM) return;
        container.querySelector(".vehicle-cap-value")?.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            this._beginVehicleCapEdit(actor, event.currentTarget);
        });
    }

    static _beginVehicleCapEdit(actor, element) {
        const base = parseFloat(element.dataset.base) || 0;
        const input = createElement(`<input type="number" class="vehicle-cap-input" value="${base}" step="1" min="0">`);
        element.replaceWith(input);
        input.focus();
        input.select();

        let finished = false;
        const finish = async (save) => {
            if (finished) return;
            finished = true;
            const value = parseFloat(input.value);
            if (save && Number.isFinite(value) && value >= 0 && value !== actor.getFlag(MODULE_ID, "vehicleCapacity")) {
                await actor.setFlag(MODULE_ID, "vehicleCapacity", value);
                return;
            }
            const sheet = actor.sheet;
            if (sheet?.rendered) this.updateVehicleWeightDisplayOnly(actor, sheet.element);
        };

        input.addEventListener("change", (event) => event.stopPropagation());
        input.addEventListener("blur", () => finish(true));
        input.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" && event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            finish(event.key === "Enter");
        });
    }

    static async updateVehicleWeightDisplayOnly(actor, html) {
        if (!findTab(html, "cargo")?.querySelector(".weight-system-container.vehicle-weight")) return;
        const ctx = this.buildContext(actor, { vehicle: true });
        this.renderVehicleWeightDisplay(html, actor, this.calculateVehicleWeightSync(actor, ctx));
        this.applyVehicleDecorations(html, ctx);
    }

    static applyVehicleDecorations(html, ctx) {
        this.applyVehicleCargoWeights(html, ctx);
        this.applyVehicleWeaponsArmorWeights(html, ctx);
        this.applyVehicleContainerIndicators(html, ctx);
    }

    static applyVehicleCargoWeights(html, ctx) {
        const cargoTab = findTab(html, "cargo");
        if (!cargoTab) return;
        cargoTab.querySelectorAll(".weight-inline-display").forEach(el => el.remove());
        for (const row of cargoTab.querySelectorAll(".item[data-item-id]")) {
            const item = ctx.actor.items.get(row.dataset.itemId);
            if (!item) continue;
            const result = this.computeItem(ctx, item);
            if (result.base <= 0) continue;
            row.querySelector(".item-properties")?.prepend(createElement(this.weightLabelHtml(result, "property ws-vehicle-label")));
        }
    }

    static applyVehicleWeaponsArmorWeights(html, ctx) {
        const weaponsTab = findTab(html, "weapons");
        if (!weaponsTab) return;
        weaponsTab.querySelectorAll(".weight-inline-display").forEach(el => el.remove());
        for (const row of weaponsTab.querySelectorAll(".item[data-item-id]")) {
            const item = ctx.actor.items.get(row.dataset.itemId);
            if (!item || (item.type !== "weapon" && item.type !== "armor")) continue;
            const result = this.computeItem(ctx, item);
            if (result.base <= 0) continue;
            const label = createElement(this.weightLabelHtml(result, "ws-vehicle-weapon-label"));
            const badge = row.querySelector(".mounted-badge");
            if (badge) badge.after(label);
            else (row.querySelector(".item-controls") ?? row.querySelector(".item-properties"))?.append(label);
        }
    }

    static applyVehicleContainerIndicators(html, ctx) {
        const cargoTab = findTab(html, "cargo");
        if (!cargoTab) return;
        cargoTab.querySelectorAll(".vehicle-container-indicator, .vehicle-contained-indicator").forEach(el => el.remove());

        for (const [id, entry] of ctx.containers) {
            const { data } = entry;
            const load = this.containerLoad(ctx, id);
            const percentage = data.capacity > 0 ? Math.min((load / data.capacity) * 100, 100) : (load > 0 ? 100 : 0);
            cargoTab.querySelector(`.item[data-item-id="${id}"] .item-details`)?.append(createElement(`
                <div class="vehicle-container-indicator">
                    <span class="ws-container-label">${this.renderContainerIcon(data.icon)} ${CONTAINER_SHORT_LABELS[data.containerType] || "CONT"}:</span>
                    <div class="ws-container-bar ws-small" data-tooltip="${esc(`${fmt(load)}/${fmt(data.capacity)} units`)}">
                        <div class="ws-container-fill" style="width: ${percentage}%; background: ${this.getWeightBarColor(percentage)};"></div>
                    </div>
                </div>`));
        }

        for (const [itemId, containerId] of ctx.containedIn) {
            const entry = ctx.containers.get(containerId);
            cargoTab.querySelector(`.item[data-item-id="${itemId}"] .item-name`)?.prepend(createElement(
                `<span class="vehicle-contained-indicator" data-tooltip="${esc(`In container: ${entry.item.name}`)}">↳ ${this.renderContainerIcon(entry.data.icon)}</span>`));
        }
    }

    static addVehicleInlineWeights(html, actor) {
        this.applyVehicleCargoWeights(html, this.buildContext(actor, { vehicle: true }));
    }

    static addVehicleWeaponsArmorInlineWeights(html, actor) {
        this.applyVehicleWeaponsArmorWeights(html, this.buildContext(actor, { vehicle: true }));
    }

    static addVehicleContainerIndicators(html, actor) {
        this.applyVehicleContainerIndicators(html, this.buildContext(actor, { vehicle: true }));
    }

    static onItemChange(item, changes, options = {}) {
        if (!game.settings.get(MODULE_ID, "enableWeightSystem")) return;
        const actor = item.parent;
        if (!actor || actor.documentName !== "Actor") return;
        this.scheduleInjurySync(actor);
        this.scheduleImmobileRefresh(actor);
        const sheet = actor.sheet;
        if (!sheet?.rendered) return;

        const flagChanges = changes ? foundry.utils.getProperty(changes, `flags.${MODULE_ID}`) : null;
        const structural = !!flagChanges && ["containedIn", "-=containedIn", "isContainer", "-=isContainer", "containerData"]
            .some(key => key in flagChanges);
        this.scheduleWeightUpdate(actor, { fullRender: structural && options.render === false });
    }

    static onRenderActorSheet(...args) {
        return this.onInitialRender(...args);
    }

    static onPreCreateItem(item, data, options, userId) {
        const containerId = item.getFlag(MODULE_ID, "containedIn");
        if (!containerId || options?.keepId) return;
        const container = item.parent?.items?.get(containerId);
        if (container && this.isContainer(container) && !this.isContainer(item)) return;
        item.updateSource({ [`flags.${MODULE_ID}.-=containedIn`]: null });
    }

    static async clearContents(actor, containerId) {
        const updates = actor.items
            .filter(i => i.getFlag(MODULE_ID, "containedIn") === containerId)
            .map(i => ({ _id: i.id, [`flags.${MODULE_ID}.-=containedIn`]: null }));
        if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
    }

    static BAG_MOVE_TIMEOUT = 15000;
    static bagCopies = new Map();
    static bagMoves = new Map();

    static patchBagStacking(actor) {
        let proto = Object.getPrototypeOf(actor);
        while (proto && !Object.hasOwn(proto, "automaticallyStackItems")) proto = Object.getPrototypeOf(proto);
        const original = proto?.automaticallyStackItems;
        if (typeof original !== "function" || original._wsKeepsBags) return;
        const patched = function (newItem) {
            if (WeightSystem.isFilledBagElsewhere(newItem, this)) return [];
            return original.call(this, newItem);
        };
        patched._wsKeepsBags = true;
        proto.automaticallyStackItems = patched;
    }

    static isFilledBagElsewhere(newItem, target) {
        const id = newItem?._id;
        if (!id || newItem.flags?.[MODULE_ID]?.isContainer !== true) return false;
        for (const actor of [...game.actors, ...Object.values(game.actors.tokens)]) {
            if (!actor || actor.uuid === target.uuid || !this.isContainer(actor.items.get(id))) continue;
            if (actor.items.some(i => i.getFlag(MODULE_ID, "containedIn") === id)) return true;
        }
        return false;
    }

    static trackBagCopy(item, data, options) {
        if (!data?._id || !this.isContainer(item) || item.parent?.documentName !== "Actor") return;
        this.bagCopies.set(data._id, {
            name: item.name,
            parentUuid: item.parent.uuid,
            keepId: options?.keepId === true,
            time: Date.now(),
            bag: null
        });
    }

    static matchBagCopy(item, userId) {
        if (userId !== game.user.id || !this.isContainer(item) || !item.parent) return;
        for (const copy of this.bagCopies.values()) {
            if (copy.bag || copy.name !== item.name || copy.parentUuid !== item.parent.uuid) continue;
            copy.bag = item;
            return;
        }
    }

    static isPaidTrade(source, copy) {
        return source.type === "container" && !copy.keepId && !source.getFlag(game.system.id, "items-free");
    }

    static trackBagMove(item, options) {
        const source = item.parent;
        const copy = this.bagCopies.get(item.id);
        if (!copy || source?.documentName !== "Actor") return;
        this.bagCopies.delete(item.id);
        const fresh = Date.now() - copy.time < this.BAG_MOVE_TIMEOUT;
        if (!fresh || !copy.bag?.parent || copy.bag.parent.uuid === source.uuid) return;
        if (!options?.deleteInstalled || this.isPaidTrade(source, copy)) return;
        const contents = this.buildContext(source).containers.get(item.id)?.contents ?? [];
        if (contents.length) this.bagMoves.set(item.id, { bag: copy.bag, contentIds: contents.map(i => i.id) });
    }

    static toTransferData(item, newId, bagId) {
        const data = item.toObject();
        data._id = newId;
        data.flags ??= {};
        if (item.system?.hasInstalled && typeof item.createInstalledObjectData === "function") {
            foundry.utils.setProperty(data.flags, `${game.system.id}.cprInstallTree`, item.createInstalledObjectData());
        }
        foundry.utils.setProperty(data.flags, `${MODULE_ID}.containedIn`, bagId);
        delete data.flags[VAS_ID];
        return data;
    }

    static async moveBagContents(source, bag, contentIds) {
        const target = bag.parent;
        const items = contentIds.map(id => source.items.get(id)).filter(Boolean);
        const newIds = new Map(items.map(i => [i.id, target.items.has(i.id) ? foundry.utils.randomID() : i.id]));
        await target.createEmbeddedDocuments(
            "Item",
            items.map(i => this.toTransferData(i, newIds.get(i.id), bag.id)),
            { keepId: true, createInstalled: true, CPRsplitStack: true, cprSkipMookAutoInstall: true }
        );

        const moved = items.filter(i => target.items.has(newIds.get(i.id)));
        const movedIds = new Set(moved.map(i => i.id));
        const deleteIds = new Set();
        const updates = [];
        for (const item of moved) {
            const loadedElsewhere = item.type === "ammo"
                && source.items.some(i => !movedIds.has(i.id) && i.system?.installedItems?.list?.includes(item.id));
            if (loadedElsewhere) {
                updates.push({ _id: item.id, "system.amount": 0, [`flags.${MODULE_ID}.-=containedIn`]: null });
                continue;
            }
            deleteIds.add(item.id);
            if (!item.system?.hasInstalled) continue;
            for (const child of item.recursiveGetAllInstalledItems()) {
                if (child.type !== "ammo" || child.system.amount === 0) deleteIds.add(child.id);
            }
        }
        if (updates.length) await source.updateEmbeddedDocuments("Item", updates);
        if (deleteIds.size) {
            await source.deleteEmbeddedDocuments("Item", [...deleteIds], { unloadAmmo: false, deleteInstalled: true });
        }

        if (moved.length < items.length) {
            WeightSystem.notify("warn", `Some items in ${bag.name} could not be moved and stayed with ${source.name}.`);
        } else {
            WeightSystem.notify("info", `${bag.name} moved to ${target.name} with its contents (${moved.length} items)`, { fullOnly: true });
        }
    }

    static async cleanupAfterItemCreate(item, userId) {
        if (userId !== game.user.id) return;
        const actor = item.parent;
        if (!actor || actor.documentName !== "Actor") return;
        const containerId = item.getFlag(MODULE_ID, "containedIn");
        if (!containerId || this.isContainer(actor.items.get(containerId))) return;
        try {
            await item.unsetFlag(MODULE_ID, "containedIn");
        } catch (e) {
            console.warn("Weight System: Could not clear the old container of a moved item", e);
        }
    }

    static async cleanupAfterItemDelete(item, userId) {
        if (userId !== game.user.id) return;
        const actor = item.parent;
        if (!actor || actor.documentName !== "Actor" || !this.isContainer(item)) return;
        const move = this.bagMoves.get(item.id);
        this.bagMoves.delete(item.id);
        try {
            if (move) await this.moveBagContents(actor, move.bag, move.contentIds);
        } catch (e) {
            console.error("Weight System: Could not move the contents of a container", e);
            WeightSystem.notify("warn", `Some items in ${item.name} could not be moved and stayed with ${actor.name}.`);
        }
        try {
            await this.clearContents(actor, item.id);
        } catch (e) {
            console.warn("Weight System: Could not clear contents of deleted container", e);
        }
    }

    static async cleanupAfterItemUpdate(item, changes, userId) {
        if (userId !== game.user.id) return;
        const actor = item.parent;
        if (!actor || actor.documentName !== "Actor") return;
        const flagChanges = foundry.utils.getProperty(changes, `flags.${MODULE_ID}`);
        if (!flagChanges) return;
        try {
            if (flagChanges.isContainer === false || "-=isContainer" in flagChanges) {
                await this.clearContents(actor, item.id);
            }
            if (flagChanges.isContainer === true && item.getFlag(MODULE_ID, "containedIn")) {
                await item.unsetFlag(MODULE_ID, "containedIn");
            }
        } catch (e) {
            console.warn("Weight System: Container cleanup failed", e);
        }
    }

    static async onRenderItemSheet(app, html, data) {
        if (!game.settings.get(MODULE_ID, "enableWeightSystem")) return;

        const item = app.item;
        if (!item || NON_PHYSICAL_TYPES.has(item.type)) return;

        const editable = app.isEditable;
        const dis = editable ? "" : " disabled";
        const weightData = item.getFlag(MODULE_ID, "weight") || { value: 0 };
        const isContainer = this.isContainer(item);
        const containerData = this.getContainerData(item);
        const capacityBonus = num(item.getFlag(MODULE_ID, "capacityBonus")?.value, 0);
        const upgradeData = item.getFlag(MODULE_ID, "upgradeData") || {};

        let fields = `
            <div class="weight-system-fields">
                <div class="ws-field-row">
                    <div class="ws-field">
                        <label><strong>Weight:</strong></label>
                        <input type="number" class="weight-input" value="${esc(num(weightData.value, 0))}" step="0.1" min="0"${dis}>
                        <span>units</span>
                    </div>
                    <div class="ws-field">
                        <input type="checkbox" class="container-checkbox"${isContainer ? " checked" : ""}${dis}>
                        <label>Container</label>
                    </div>
                </div>`;

        if (item.type === "cyberware" || item.type === "itemUpgrade") {
            const label = item.type === "cyberware"
                ? "Capacity Bonus (when installed):"
                : "Cargo Capacity Bonus (when mounted on a vehicle):";
            const hint = item.type === "cyberware" ? "units added to max capacity" : "units added to vehicle cargo capacity";
            fields += `
                <div class="ws-field ws-divider">
                    <label><strong>${label}</strong></label>
                    <input type="number" class="capacity-bonus-input" value="${esc(capacityBonus)}" step="1" min="0"${dis}>
                    <span class="ws-hint">${hint}</span>
                </div>`;
        }

        if (item.type === "itemUpgrade") {
            fields += `
                <div class="upgrade-settings ws-subpanel">
                    <div class="ws-subtitle">Upgrade Weight Behavior:</div>
                    <div class="ws-field">
                        <input type="checkbox" class="weightless-when-attached"${upgradeData.weightlessWhenAttached ? " checked" : ""}${dis}>
                        <label>Weightless when attached</label>
                    </div>
                    <div class="ws-field">
                        <label>Additional adjustment to item:</label>
                        <input type="text" class="additional-weight-input" value="${esc(formatAdjustment(upgradeData))}" placeholder="-1 or -20%"${dis}>
                        <span class="ws-hint">units, or % of the item's weight</span>
                    </div>
                </div>`;
        }

        if (isContainer) {
            const type = containerData.containerType;
            fields += `
                <div class="container-settings ws-subpanel">
                    <div class="ws-field-row">
                        <div class="ws-field">
                            <label><strong>Container Type:</strong></label>
                            <select class="container-type-select"${dis}>
                                ${Object.entries(CONTAINER_TYPE_LABELS).map(([value, label]) =>
                                    `<option value="${value}"${type === value ? " selected" : ""}>${value === "multi" ? "Multi-Functional (All Types)" : label}</option>`).join("")}
                            </select>
                        </div>
                    </div>`;

            if (type === "multi") {
                fields += `
                    <div class="ws-field weight-reduction-row">
                        <label><strong>Weight Reduction:</strong></label>
                        <input type="number" class="weight-reduction-input" value="${esc(containerData.weightReduction)}" step="0.1" min="0" max="1"${dis}>
                        <span class="ws-hint">(0.0=weightless, 1.0=full weight)</span>
                    </div>`;
            } else {
                fields += `
                    <div class="specialized-info">Specialized Container: Items inside are weightless!</div>`;
            }

            fields += `
                    <div class="ws-field capacity-row">
                        <label><strong>Capacity:</strong></label>
                        <input type="number" class="capacity-input" value="${esc(containerData.capacity)}" step="1" min="0"${dis}>
                        <span>units</span>
                    </div>
                    <div class="ws-icon-section">
                        <div class="ws-field">
                            <label><strong>Container Icon:</strong></label>
                            <div class="container-icon-picker">
                                ${CONTAINER_ICON_OPTIONS.map(icon =>
                                    `<button type="button" class="icon-option${containerData.icon === icon ? " selected" : ""}" data-icon="${icon}"${dis}>${this.renderContainerIcon(icon)}</button>`).join("")}
                            </div>
                        </div>
                        <p class="ws-howto-title">To use this container:</p>
                        <p class="ws-hint">1. Put this container on a character<br>2. Drag items onto it in the Containers section, or right-click an item → "Put in Container"</p>
                        ${type !== "multi" ? `<p class="ws-only-holds">This container only holds: ${esc(CONTAINER_TYPE_LABELS[type].replace(" Container", ""))} items</p>` : ""}
                    </div>
                </div>`;
        }
        fields += "</div>";

        const element = toElement(html);
        const target = element?.querySelector(".window-content") ?? element;
        if (!target) return;
        target.querySelector(".weight-system-fields")?.remove();
        const panel = createElement(fields);
        target.append(panel);
        if (!editable) return;

        panel.addEventListener("change", (event) => event.stopPropagation());
        panel.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" || !event.target.matches("input")) return;
            event.preventDefault();
            event.target.blur();
        });
        const on = (selector, type, handler) => panel.querySelectorAll(selector).forEach(el => el.addEventListener(type, handler));

        const setFlag = (key, value, options = { render: false }) =>
            item.update({ [`flags.${MODULE_ID}.${key}`]: value }, options);
        const updateContainerData = (patch, options) => {
            const current = item.getFlag(MODULE_ID, "containerData") || {};
            return setFlag("containerData", { ...current, ...patch }, options);
        };
        const safely = (fn) => async (event) => {
            try {
                await fn(event);
            } catch (error) {
                console.error("Weight System: Error saving item settings:", error);
            }
        };

        on(".weight-input", "change", safely(async (event) => {
            await setFlag("weight", { value: Math.max(0, num(event.target.value, 0)) });
        }));

        on(".capacity-bonus-input", "change", safely(async (event) => {
            await setFlag("capacityBonus", { value: Math.max(0, num(event.target.value, 0)) });
        }));

        on(".container-checkbox", "change", safely(async (event) => {
            if (event.target.checked) {
                const existing = item.getFlag(MODULE_ID, "containerData");
                const update = { [`flags.${MODULE_ID}.isContainer`]: true };
                if (!existing) {
                    update[`flags.${MODULE_ID}.containerData`] = {
                        containerType: "multi",
                        weightReduction: 1,
                        capacity: 50,
                        allowedTypes: [...CONTAINER_CATEGORIES],
                        icon: "fa:box-open"
                    };
                }
                await item.update(update);
            } else {
                await setFlag("isContainer", false, {});
            }
        }));

        on(".container-type-select", "change", safely(async (event) => {
            const type = event.target.value;
            await updateContainerData({
                containerType: type,
                weightReduction: type === "multi" ? 1 : 0,
                allowedTypes: type === "multi" ? [...CONTAINER_CATEGORIES] : [type],
                icon: this.normalizeIcon(item.getFlag(MODULE_ID, "containerData")?.icon)
            }, {});
        }));

        on(".weight-reduction-input", "change", safely(async (event) => {
            const reduction = Math.min(1, Math.max(0, num(event.target.value, 1)));
            event.target.value = reduction;
            await updateContainerData({ weightReduction: reduction });
        }));

        on(".capacity-input", "change", safely(async (event) => {
            const capacity = Math.max(0, num(event.target.value, 50));
            event.target.value = capacity;
            await updateContainerData({ capacity });
        }));

        on(".icon-option", "click", safely(async (event) => {
            event.preventDefault();
            const button = event.currentTarget;
            const icon = this.normalizeIcon(button.dataset.icon);
            await updateContainerData({ icon });
            button.closest(".container-icon-picker").querySelectorAll(".icon-option").forEach(el => el.classList.toggle("selected", el === button));
        }));

        on(".weightless-when-attached", "change", safely(async (event) => {
            const current = item.getFlag(MODULE_ID, "upgradeData") || {};
            await setFlag("upgradeData", { ...current, weightlessWhenAttached: event.target.checked });
        }));

        on(".additional-weight-input", "change", safely(async (event) => {
            const current = item.getFlag(MODULE_ID, "upgradeData") || {};
            const parsed = parseAdjustment(event.target.value);
            if (!parsed) {
                WeightSystem.notify("warn", `"${event.target.value}" isn't a valid adjustment. Use a number like -1 or a percentage like -20%.`);
                event.target.value = formatAdjustment(current);
                return;
            }
            const next = { ...current, additionalWeight: parsed.value, additionalWeightPercent: parsed.percent };
            event.target.value = formatAdjustment(next);
            await setFlag("upgradeData", next);
        }));
    }

    static extractWeightFlags(source) {
        const flags = foundry.utils.getProperty(source, `flags.${MODULE_ID}`) || {};
        const weight = num(flags.weight?.value, 0);
        const result = {};
        if (weight > 0) result.weight = { value: weight };
        if (flags.isContainer === true && flags.containerData) {
            result.isContainer = true;
            result.containerData = foundry.utils.deepClone(flags.containerData);
        }
        if (flags.upgradeData) result.upgradeData = foundry.utils.deepClone(flags.upgradeData);
        if (num(flags.capacityBonus?.value, 0) > 0) result.capacityBonus = { value: num(flags.capacityBonus.value, 0) };
        return Object.keys(result).length ? result : null;
    }

    static async recalculateWeightsFromDirectory(actor) {
        WeightSystem.notify("info", "Syncing weights...", { fullOnly: true });
        const field = `flags.${MODULE_ID}`;

        const byName = new Map();
        let compendiumSources = 0;
        const weightedPacks = game.packs.filter(p => p.metadata.type === "Item" && p.metadata.label.includes("(Weighted)"));
        for (const pack of weightedPacks) {
            const index = await pack.getIndex({ fields: [field] });
            for (const entry of index) {
                const flags = this.extractWeightFlags(entry);
                if (flags) {
                    byName.set(entry.name, { flags, source: "compendium" });
                    compendiumSources++;
                }
            }
        }
        for (const worldItem of game.items) {
            const flags = this.extractWeightFlags(worldItem);
            if (flags) byName.set(worldItem.name, { flags, source: "directory" });
        }

        const matches = [];
        for (const item of actor.items) {
            const match = byName.get(item.name);
            if (match) matches.push({ item, ...match });
        }
        if (matches.length === 0) {
            WeightSystem.notify("warn", "No matching items found in weighted compendiums or Items Directory.");
            return;
        }

        const conflicts = matches.filter(({ item, flags }) => {
            const current = this.getBaseWeight(item);
            return current > 0 && flags.weight && current !== flags.weight.value;
        });

        let overwrite = true;
        if (conflicts.length > 0) {
            const choice = await DialogV2.wait({
                window: { title: "Sync Weights" },
                position: { width: 400 },
                content: `<p>${conflicts.length} item(s) already have a different weight set:</p>
                    <p class="ws-hint">${conflicts.slice(0, 10).map(c => esc(c.item.name)).join(", ")}${conflicts.length > 10 ? ", ..." : ""}</p>
                    <p>Overwrite them, or only fill in items without a weight?</p>`,
                buttons: [
                    { action: "overwrite", icon: "fas fa-rotate", label: "Overwrite" },
                    { action: "fill", icon: "fas fa-fill-drip", label: "Only Missing", default: true },
                    { action: "cancel", icon: "fas fa-times", label: "Cancel" }
                ]
            });
            if (!choice || choice === "cancel") return;
            overwrite = choice === "overwrite";
        }

        const updates = [];
        for (const { item, flags } of matches) {
            const update = { _id: item.id };
            const hasWeight = this.getBaseWeight(item) > 0;
            if (flags.weight && (overwrite || !hasWeight)) update[`flags.${MODULE_ID}.weight`] = flags.weight;
            if (flags.isContainer && (overwrite || !this.isContainer(item))) {
                update[`flags.${MODULE_ID}.isContainer`] = true;
                update[`flags.${MODULE_ID}.containerData`] = flags.containerData;
            }
            if (flags.upgradeData && (overwrite || !item.getFlag(MODULE_ID, "upgradeData"))) {
                update[`flags.${MODULE_ID}.upgradeData`] = flags.upgradeData;
            }
            if (flags.capacityBonus && (overwrite || !item.getFlag(MODULE_ID, "capacityBonus"))) {
                update[`flags.${MODULE_ID}.capacityBonus`] = flags.capacityBonus;
            }
            if (Object.keys(update).length > 1) updates.push(update);
        }

        if (updates.length === 0) {
            WeightSystem.notify("info", "All matching items are already up to date.");
            return;
        }
        await actor.updateEmbeddedDocuments("Item", updates);
        WeightSystem.notify("info", `Synced ${updates.length} item(s).`, { fullOnly: true });
        console.log(`Weight System: Sync complete. ${matches.length} matched (${compendiumSources} compendium entries scanned), ${updates.length} updated.`);
    }

    static exportWeightedItems() {
        const data = {};
        for (const item of game.items) {
            const weight = this.getBaseWeight(item);
            if (weight > 0) data[item.name] = weight;
        }
        console.log("=== WEIGHTED ITEMS EXPORT ===");
        console.log(JSON.stringify(data, null, 2));
        return data;
    }

    static async exportCompendiumWeights(packName) {
        const pack = game.packs.get(packName);
        if (!pack) {
            console.error(`Pack "${packName}" not found. Available:`, game.packs.map(p => p.collection));
            return;
        }
        const index = await pack.getIndex({ fields: [`flags.${MODULE_ID}.weight`] });
        const data = {};
        for (const entry of index) {
            const weight = num(foundry.utils.getProperty(entry, `flags.${MODULE_ID}.weight.value`), 0);
            if (weight > 0) data[entry.name] = weight;
        }
        console.log(`=== EXPORT: ${packName} (${Object.keys(data).length} items) ===`);
        console.log(JSON.stringify(data, null, 2));
        return data;
    }

    static async loadDefaultWeights() {
        try {
            const resp = await fetch(`modules/${MODULE_ID}/data/default-weights.json`);
            if (!resp.ok) {
                console.error("Weight System: Failed to fetch default-weights.json, status:", resp.status);
                return {};
            }
            return await resp.json();
        } catch (e) {
            console.error("Weight System: Failed to load weights:", e);
            return {};
        }
    }

    static buildWeightMatcher(weights, laxMatching) {
        const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const patterns = laxMatching
            ? Object.keys(weights)
                .sort((a, b) => b.length - a.length)
                .map(key => ({ key, re: new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(key)}(?![\\p{L}\\p{N}])`, "iu") }))
            : [];
        return (itemName) => {
            if (weights[itemName] !== undefined) return weights[itemName];
            for (const { key, re } of patterns) {
                if (re.test(itemName)) {
                    console.log(`Weight System: Lax match "${itemName}" ← "${key}"`);
                    return weights[key];
                }
            }
            return null;
        };
    }

    static findWeightData(itemName, weights, laxMatching) {
        return this.buildWeightMatcher(weights, laxMatching)(itemName);
    }

    static async cloneCompendiumWithWeights(sourcePackName, weights, laxMatching = false) {
        const sourcePack = game.packs.get(sourcePackName);
        if (!sourcePack) {
            WeightSystem.notify("error", `Compendium "${sourcePackName}" not found!`);
            return;
        }

        const meta = sourcePack.metadata;
        const newName = `${meta.name}-weighted`;
        const newLabel = `${meta.label} (Weighted)`;

        const existing = game.packs.get(`world.${newName}`);
        if (existing) {
            const confirm = await DialogV2.confirm({
                window: { title: "Overwrite?" },
                content: `<p>"${esc(newLabel)}" exists. Delete and recreate?</p>`
            });
            if (!confirm) return;
            await existing.deleteCompendium();
        }

        WeightSystem.notify("info", `Creating "${newLabel}"...`, { fullOnly: true });

        const folderName = "Weighted Compendiums";
        let folder = game.folders.find(f => f.name === folderName && f.type === "Compendium");
        if (!folder) {
            folder = await Folder.create({ name: folderName, type: "Compendium", color: "#7a4988" });
            console.log(`Weight System: Created folder "${folderName}"`);
        }

        const newPack = await foundry.documents.collections.CompendiumCollection.createCompendium({
            name: newName,
            label: newLabel,
            type: meta.type,
            system: meta.system
        });
        await newPack.configure({ folder: folder.id });

        const sourceItems = await sourcePack.getDocuments();
        const match = this.buildWeightMatcher(weights, laxMatching);
        let weightedCount = 0;
        let containerCount = 0;
        let upgradeCount = 0;
        let bonusCount = 0;

        const itemsToCreate = sourceItems.map(src => {
            const obj = src.toObject();
            delete obj._id;

            const matchedData = match(src.name);
            if (matchedData === null || matchedData === undefined) return obj;

            obj.flags = obj.flags || {};
            const flags = obj.flags[MODULE_ID] = obj.flags[MODULE_ID] || {};

            if (typeof matchedData === "number") {
                flags.weight = { value: matchedData };
                weightedCount++;
                return obj;
            }
            if (typeof matchedData !== "object") return obj;

            if (matchedData.weight !== undefined) {
                flags.weight = { value: num(matchedData.weight, 0) };
                weightedCount++;
            }

            if (matchedData.container) {
                const config = matchedData.container;
                const containerType = CONTAINER_TYPE_LABELS[config.type] ? config.type : "multi";
                flags.isContainer = true;
                flags.containerData = {
                    containerType,
                    capacity: Math.max(0, num(config.capacity, 50)),
                    weightReduction: containerType === "multi" ? Math.min(1, Math.max(0, num(config.reduction, 1))) : 0,
                    allowedTypes: containerType === "multi" ? [...CONTAINER_CATEGORIES] : [containerType],
                    icon: this.normalizeIcon(config.icon)
                };
                containerCount++;
                console.log(`Weight System: Container "${src.name}" (${containerType}, ${flags.containerData.capacity} capacity)`);
            }

            if (matchedData.upgrade) {
                const config = matchedData.upgrade;
                const adjustment = parseAdjustment(config.additionalWeight) || { value: 0, percent: false };
                flags.upgradeData = {
                    weightlessWhenAttached: config.weightlessWhenAttached || false,
                    additionalWeight: adjustment.value,
                    additionalWeightPercent: adjustment.percent
                };
                upgradeCount++;
                console.log(`Weight System: Upgrade "${src.name}" (weightless: ${flags.upgradeData.weightlessWhenAttached})`);
            }

            if (num(matchedData.capacityBonus, 0) > 0) {
                flags.capacityBonus = { value: num(matchedData.capacityBonus, 0) };
                bonusCount++;
                console.log(`Weight System: Capacity bonus "${src.name}" (+${flags.capacityBonus.value})`);
            }
            return obj;
        });

        await Item.createDocuments(itemsToCreate, { pack: newPack.collection });

        WeightSystem.notify("info", `Done! ${weightedCount} weighted, ${containerCount} containers, ${upgradeCount} upgrades, ${bonusCount} capacity bonuses.`, { fullOnly: true });
        console.log(`Weight System: Cloned ${sourcePackName} -> ${newPack.collection}`);
    }

    static async openCompendiumClonerDialog() {
        const packs = game.packs.filter(p => p.metadata.type === "Item");
        if (!packs.length) {
            WeightSystem.notify("warn", "No item compendiums found!");
            return;
        }

        const options = packs.map(p => `<option value="${esc(p.collection)}">${esc(p.metadata.label)}</option>`).join("");
        const clone = async (packName, lax) => {
            const weights = await WeightSystem.loadDefaultWeights();
            if (!Object.keys(weights).length) {
                WeightSystem.notify("error", "No weights in default-weights.json!");
                return;
            }
            await WeightSystem.cloneCompendiumWithWeights(packName, weights, lax);
        };
        const run = (lax) => (event, button) => {
            clone(button.form.elements.pack.value, lax);
        };

        DialogV2.wait({
            window: { title: "Clone Compendium with Weights" },
            position: { width: 440 },
            content: `
                <div class="ws-cloner-form">
                    <div class="ws-cloner-row">
                        <label><strong>Select Compendium:</strong></label>
                        <select name="pack">${options}</select>
                    </div>
                    <p class="ws-hint">
                        Creates a copy with weights from:<br>
                        <code>modules/${MODULE_ID}/data/default-weights.json</code>
                    </p>
                </div>`,
            buttons: [
                { action: "lax", icon: "fas fa-copy", label: "Lax Clone", callback: run(true) },
                { action: "strict", icon: "fas fa-copy", label: "Strict Clone", default: true, callback: run(false) }
            ],
            render: (event, dialog) => {
                dialog.element.querySelector('button[data-action="lax"]').dataset.tooltip = 'Whole-word matching: "Viper" will also match "Militech Viper" (longest match wins)';
                dialog.element.querySelector('button[data-action="strict"]').dataset.tooltip = "Exact matching: Only items with identical names receive weights";
            }
        });
    }
}

Hooks.once("init", () => {
    WeightSystem.initialize();
});

window.WeightSystem = WeightSystem;
