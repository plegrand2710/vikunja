/**
 * Store Pinia central — FridgeFlow / Meal Planner
 *
 * Les données (recettes, inventaire, planning, contraintes) sont stockées
 * côté serveur et partagées entre tous les utilisateurs du foyer.
 *
 * - Au chargement : fetch depuis l'API backend
 * - À chaque modification : sauvegarde immédiate en localStorage (cache local)
 *   + PUT vers l'API avec un debounce de 1 seconde
 */
import { generateUUID } from '@/utils/uuid'
import { ref, computed } from 'vue'
import { defineStore } from 'pinia'
import FridgeflowService from '@/services/fridgeflow'

// ─────────────────────────────────────────────
// TYPES — le modèle de données complet
// ─────────────────────────────────────────────

export type DietType = 'vegan' | 'fish' | 'all'
export type MealSlot = 'breakfast' | 'lunch' | 'dinner'
export type IngredientUnit = 'g' | 'kg' | 'ml' | 'l' | 'pièce' | 'cs' | 'cc'
export type IngredientCategory =
	| 'légume'
	| 'fruit'
	| 'viande'
	| 'poisson'
	| 'féculent'
	| 'produit laitier'
	| 'épice'
	| 'autre'

export interface Ingredient {
	name: string
	qty: number
	unit: IngredientUnit
	category: IngredientCategory
}

export interface Recipe {
	id: string
	name: string
	slot: MealSlot | 'any'
	diet: DietType
	tags: string[]
	calories: number
	prepTime: number        // minutes
	cookTime: number        // minutes
	servings: number
	ingredients: Ingredient[]
	steps: string[]
	origin: 'manual' | 'claude'
	rating: 1 | 2 | 3 | 4 | 5
	usageCount: number
	lastUsed: string | null // ISO date
	createdAt: string
	notes: string
}

export interface InventoryItem extends Ingredient {
	id: string
	location: 'fridge' | 'pantry'
	expiry: string | null   // ISO date — alerte si < 3 jours
	addedAt: string
}

export interface PlannedMeal {
	recipeId: string
	name: string            // dénormalisé pour affichage rapide
	calories: number
	diet: DietType
	locked: boolean         // verrouillé = pas remplacé par "régénérer"
}

export interface DayPlan {
	breakfast: PlannedMeal | null
	lunch: PlannedMeal | null
	dinner: PlannedMeal | null
}

export interface WeekPlan {
	weekStart: string       // lundi de la semaine ISO (ex: "2026-03-16")
	days: Record<string, DayPlan>
}

export interface DayConstraint {
	diet: DietType
	maxCal: number | null
	mustUseIngredient: string | null
}

export interface ConstraintProfile {
	id: string
	name: string
	global: {
		maxCalPerMeal: number
		maxCalPerDay: number
	}
	days: Record<string, DayConstraint>
}

export interface Constraints {
	global: {
		maxCalPerMeal: number
		maxCalPerDay: number
	}
	days: Record<string, DayConstraint>
	profiles: ConstraintProfile[]
}

// ─────────────────────────────────────────────
// CONSTANTES
// ─────────────────────────────────────────────

export const DAYS = [
	'monday',
	'tuesday',
	'wednesday',
	'thursday',
	'friday',
	'saturday',
	'sunday',
] as const

export const DAYS_FR: Record<string, string> = {
	monday: 'Lundi',
	tuesday: 'Mardi',
	wednesday: 'Mercredi',
	thursday: 'Jeudi',
	friday: 'Vendredi',
	saturday: 'Samedi',
	sunday: 'Dimanche',
}

export const SLOTS_FR: Record<MealSlot, string> = {
	breakfast: 'Petit-déjeuner',
	lunch: 'Déjeuner',
	dinner: 'Dîner',
}

export const DIET_LABELS: Record<DietType, string> = {
	vegan: '🥦 Vegan',
	fish: '🐟 Poisson',
	all: '🍽️ Tout',
}

// ─────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────

function generateId(): string {
	return generateUUID()
}

function getCurrentWeekStart(): string {
	const now = new Date()
	const day = now.getDay()
	const diff = day === 0 ? -6 : 1 - day
	const monday = new Date(now)
	monday.setDate(now.getDate() + diff)
	return monday.toISOString().split('T')[0]
}

function emptyDayPlan(): DayPlan {
	return { breakfast: null, lunch: null, dinner: null }
}

function defaultDayConstraints(): Record<string, DayConstraint> {
	const result: Record<string, DayConstraint> = {}
	for (const day of DAYS) {
		result[day] = { diet: 'all', maxCal: null, mustUseIngredient: null }
	}
	return result
}

function emptyWeekPlan(weekStart?: string): WeekPlan {
	const days: Record<string, DayPlan> = {}
	for (const day of DAYS) {
		days[day] = emptyDayPlan()
	}
	return { weekStart: weekStart ?? getCurrentWeekStart(), days }
}

// ─────────────────────────────────────────────
// PERSISTANCE — localStorage (cache local)
// ─────────────────────────────────────────────

const STORAGE_KEYS = {
	recipes:     'fridgeflow_recipes',
	inventory:   'fridgeflow_inventory',
	weekPlan:    'fridgeflow_weekplan',
	weekPlans:   'fridgeflow_weekplans',
	constraints: 'fridgeflow_constraints',
} as const

function loadFromStorage<T>(key: string, fallback: T): T {
	try {
		const raw = localStorage.getItem(key)
		return raw ? (JSON.parse(raw) as T) : fallback
	} catch {
		return fallback
	}
}

function saveToStorage(key: string, value: unknown): void {
	try {
		localStorage.setItem(key, JSON.stringify(value))
	} catch (e) {
		console.error('[mealplanner] Erreur localStorage:', e)
	}
}

// ─────────────────────────────────────────────
// LE STORE
// ─────────────────────────────────────────────

export const useMealPlannerStore = defineStore('mealPlanner', () => {

	// ── STATE ──────────────────────────────────

	const recipes = ref<Recipe[]>(
		loadFromStorage(STORAGE_KEYS.recipes, []),
	)

	const inventory = ref<InventoryItem[]>(
		loadFromStorage(STORAGE_KEYS.inventory, []),
	)

	/** Toutes les semaines connues, indexées par weekStart */
	const allWeekPlansInit = loadFromStorage<Record<string, WeekPlan>>(STORAGE_KEYS.weekPlans, {})
	const allWeekPlans = ref<Record<string, WeekPlan>>(allWeekPlansInit)

	/** Semaine actuellement affichée */
	const _initWs = getCurrentWeekStart()
	const weekPlan = ref<WeekPlan>(allWeekPlansInit[_initWs] ?? emptyWeekPlan(_initWs))

	const constraints = ref<Constraints>(
		loadFromStorage(STORAGE_KEYS.constraints, {
			global: { maxCalPerMeal: 700, maxCalPerDay: 2000 },
			days: defaultDayConstraints(),
			profiles: [],
		}),
	)

	// UI state (non persisté)
	const activeSection = ref<'planning' | 'constraints' | 'inventory' | 'shopping' | 'recipes'>('planning')
	const selectedRecipeId = ref<string | null>(null)
	const activeCellSlot = ref<{ day: string; slot: MealSlot } | null>(null)
	const isLoading = ref(false)
	const loadingMessage = ref('')

	/** true une fois les premières données chargées depuis l'API */
	const isDataLoaded = ref(false)

	/** Timestamp du dernier fetch réussi depuis l'API */
	const lastFetchAt = ref(0)

	// ── DEBOUNCED API SAVES ─────────────────────

	const service = new FridgeflowService()
	const saveTimers: Record<string, ReturnType<typeof setTimeout>> = {}

	function syncWeekPlanToMap(): void {
		allWeekPlans.value[weekPlan.value.weekStart] = { ...weekPlan.value, days: { ...weekPlan.value.days } }
	}

	type SaveType = 'recipes' | 'inventory' | 'weekplans' | 'constraints'

	function debouncedSave(type: SaveType): void {
		// 1. Cache local immédiat
		if (type === 'recipes') saveToStorage(STORAGE_KEYS.recipes, recipes.value)
		else if (type === 'inventory') saveToStorage(STORAGE_KEYS.inventory, inventory.value)
		else if (type === 'weekplans') {
			syncWeekPlanToMap()
			saveToStorage(STORAGE_KEYS.weekPlans, allWeekPlans.value)
		}
		else if (type === 'constraints') saveToStorage(STORAGE_KEYS.constraints, constraints.value)

		// 2. API avec debounce
		clearTimeout(saveTimers[type])
		saveTimers[type] = setTimeout(async () => {
			try {
				if (type === 'recipes') await service.putData('recipes', recipes.value)
				else if (type === 'inventory') await service.putData('inventory', inventory.value)
				else if (type === 'weekplans') await service.putData('weekplans', allWeekPlans.value)
				else if (type === 'constraints') await service.putData('constraints', constraints.value)
			} catch (e) {
				console.error('[mealplanner] Échec sauvegarde API:', e)
			}
		}, 1000)
	}

	// ── INIT — chargement depuis l'API ──────────

	/** Délai minimum entre deux fetch (30 secondes) */
	const REFETCH_INTERVAL_MS = 30_000

	async function fetchFromAPI(): Promise<void> {
		const [recipesRaw, inventoryRaw, weekplansRaw, constraintsRaw] = await Promise.all([
			service.getData('recipes'),
			service.getData('inventory'),
			service.getData('weekplans'),
			service.getData('constraints'),
		])

		if (recipesRaw) {
			recipes.value = JSON.parse(recipesRaw) as Recipe[]
			saveToStorage(STORAGE_KEYS.recipes, recipes.value)
		}
		if (inventoryRaw) {
			inventory.value = JSON.parse(inventoryRaw) as InventoryItem[]
			saveToStorage(STORAGE_KEYS.inventory, inventory.value)
		}
		if (weekplansRaw) {
			allWeekPlans.value = JSON.parse(weekplansRaw) as Record<string, WeekPlan>
			saveToStorage(STORAGE_KEYS.weekPlans, allWeekPlans.value)
			// Recharger la semaine courante depuis les données fraîches
			const ws = getCurrentWeekStart()
			weekPlan.value = allWeekPlans.value[ws] ?? emptyWeekPlan(ws)
		}
		if (constraintsRaw) {
			constraints.value = JSON.parse(constraintsRaw) as Constraints
			saveToStorage(STORAGE_KEYS.constraints, constraints.value)
		}

		lastFetchAt.value = Date.now()
		isDataLoaded.value = true
	}

	/**
	 * Charge les données depuis l'API.
	 * - Au premier appel : toujours fetch
	 * - Appels suivants : fetch uniquement si le dernier fetch date de plus de REFETCH_INTERVAL_MS
	 * - force=true : ignore le délai et refetch toujours
	 */
	async function init(force = false): Promise<void> {
		const shouldFetch = force || !isDataLoaded.value || (Date.now() - lastFetchAt.value > REFETCH_INTERVAL_MS)
		if (!shouldFetch) return

		try {
			await fetchFromAPI()
		} catch (e) {
			console.error('[mealplanner] Échec chargement API, utilisation du cache local:', e)
			isDataLoaded.value = true
		}
	}

	// ── GETTERS ────────────────────────────────

	const selectedRecipe = computed(() =>
		recipes.value.find(r => r.id === selectedRecipeId.value) ?? null,
	)

	const fridgeItems = computed(() =>
		inventory.value.filter(item => item.location === 'fridge'),
	)

	const pantryItems = computed(() =>
		inventory.value.filter(item => item.location === 'pantry'),
	)

	const expiringItems = computed(() => {
		const threeDaysFromNow = new Date()
		threeDaysFromNow.setDate(threeDaysFromNow.getDate() + 3)
		return inventory.value.filter(item => {
			if (!item.expiry) return false
			return new Date(item.expiry) <= threeDaysFromNow
		})
	})

	const dailyCalories = computed(() => {
		const totals: Record<string, number> = {}
		for (const day of DAYS) {
			const dayPlan = weekPlan.value.days[day]
			totals[day] =
				(dayPlan.breakfast?.calories ?? 0) +
				(dayPlan.lunch?.calories ?? 0) +
				(dayPlan.dinner?.calories ?? 0)
		}
		return totals
	})

	const dayStatus = computed(() => {
		const status: Record<string, 'ok' | 'warning' | 'error'> = {}
		for (const day of DAYS) {
			const dayPlan = weekPlan.value.days[day]
			const dayConstraint = constraints.value.days[day]
			const maxCal = dayConstraint.maxCal ?? constraints.value.global.maxCalPerDay
			const calories = dailyCalories.value[day]

			if (calories > maxCal) { status[day] = 'error'; continue }
			if (calories > maxCal * 0.9) { status[day] = 'warning'; continue }

			const meals = [dayPlan.breakfast, dayPlan.lunch, dayPlan.dinner].filter(Boolean)
			const violation = meals.some(meal => {
				if (!meal) return false
				if (dayConstraint.diet === 'vegan' && meal.diet !== 'vegan') return true
				if (dayConstraint.diet === 'fish' && meal.diet === 'all') return true
				return false
			})
			status[day] = violation ? 'error' : 'ok'
		}
		return status
	})

	const cookableRecipes = computed(() => {
		const inventoryNames = inventory.value.map(i => i.name.toLowerCase())
		return recipes.value.filter(recipe =>
			recipe.ingredients.every(ingredient =>
				inventoryNames.some(name =>
					name.includes(ingredient.name.toLowerCase()) ||
					ingredient.name.toLowerCase().includes(name),
				),
			),
		)
	})

	const shoppingList = computed(() => {
		const needed: Record<string, { ingredient: Ingredient; totalQty: number }> = {}

		for (const day of DAYS) {
			const dayPlan = weekPlan.value.days[day]
			const slots: (PlannedMeal | null)[] = [dayPlan.breakfast, dayPlan.lunch, dayPlan.dinner]

			for (const meal of slots) {
				if (!meal) continue
				const recipe = recipes.value.find(r => r.id === meal.recipeId)
				if (!recipe) continue

				for (const ing of recipe.ingredients) {
					const key = `${ing.name}_${ing.unit}`
					if (needed[key]) {
						needed[key].totalQty += ing.qty
					} else {
						needed[key] = { ingredient: { ...ing }, totalQty: ing.qty }
					}
				}
			}
		}

		return Object.values(needed).map(({ ingredient, totalQty }) => {
			const inStock = inventory.value
				.filter(item => item.name.toLowerCase() === ingredient.name.toLowerCase())
				.reduce((sum, item) => sum + item.qty, 0)
			return {
				...ingredient,
				totalQty,
				inStock,
				toBuy: Math.max(0, totalQty - inStock),
				checked: false,
			}
		}).filter(item => item.toBuy > 0)
	})

	// ── ACTIONS — Navigation ────────────────────

	function setActiveSection(section: typeof activeSection.value) {
		activeSection.value = section
	}

	function setActiveCellSlot(day: string, slot: MealSlot) {
		activeCellSlot.value = { day, slot }
	}

	function clearActiveCellSlot() {
		activeCellSlot.value = null
	}

	// ── ACTIONS — Recettes ──────────────────────

	function addRecipe(recipe: Omit<Recipe, 'id' | 'createdAt' | 'usageCount' | 'lastUsed'>): Recipe {
		const newRecipe: Recipe = {
			...recipe,
			id: generateId(),
			createdAt: new Date().toISOString(),
			usageCount: 0,
			lastUsed: null,
		}
		recipes.value.push(newRecipe)
		debouncedSave('recipes')
		return newRecipe
	}

	function updateRecipe(id: string, updates: Partial<Recipe>): void {
		const index = recipes.value.findIndex(r => r.id === id)
		if (index !== -1) {
			recipes.value[index] = { ...recipes.value[index], ...updates }
			debouncedSave('recipes')
		}
	}

	function deleteRecipe(id: string): void {
		recipes.value = recipes.value.filter(r => r.id !== id)
		debouncedSave('recipes')
	}

	function selectRecipe(id: string | null): void {
		selectedRecipeId.value = id
	}

	// ── ACTIONS — Planning ──────────────────────

	function assignMeal(day: string, slot: MealSlot, recipe: Recipe): void {
		if (!weekPlan.value.days[day]) {
			weekPlan.value.days[day] = emptyDayPlan()
		}
		weekPlan.value.days[day][slot] = {
			recipeId: recipe.id,
			name: recipe.name,
			calories: recipe.calories,
			diet: recipe.diet,
			locked: false,
		}
		updateRecipe(recipe.id, {
			usageCount: recipe.usageCount + 1,
			lastUsed: new Date().toISOString().split('T')[0],
		})
		debouncedSave('weekplans')
	}

	function removeMeal(day: string, slot: MealSlot): void {
		if (weekPlan.value.days[day]) {
			weekPlan.value.days[day][slot] = null
			debouncedSave('weekplans')
		}
	}

	function toggleMealLock(day: string, slot: MealSlot): void {
		const meal = weekPlan.value.days[day]?.[slot]
		if (meal) {
			meal.locked = !meal.locked
			debouncedSave('weekplans')
		}
	}

	function clearWeek(): void {
		for (const day of DAYS) {
			weekPlan.value.days[day] = emptyDayPlan()
		}
		debouncedSave('weekplans')
	}

	function navigateWeek(direction: 'prev' | 'next'): void {
		// Sauvegarder la semaine courante dans la map avant de naviguer
		syncWeekPlanToMap()

		const current = new Date(weekPlan.value.weekStart)
		current.setDate(current.getDate() + (direction === 'next' ? 7 : -7))
		const newWeekStart = current.toISOString().split('T')[0]

		// Charger la semaine cible depuis la map, ou créer une semaine vide
		weekPlan.value = allWeekPlans.value[newWeekStart]
			? { ...allWeekPlans.value[newWeekStart] }
			: emptyWeekPlan(newWeekStart)
	}

	// ── ACTIONS — Inventaire ────────────────────

	function addInventoryItem(item: Omit<InventoryItem, 'id' | 'addedAt'>): InventoryItem {
		const newItem: InventoryItem = {
			...item,
			id: generateId(),
			addedAt: new Date().toISOString(),
		}
		inventory.value.push(newItem)
		debouncedSave('inventory')
		return newItem
	}

	function updateInventoryItem(id: string, updates: Partial<InventoryItem>): void {
		const index = inventory.value.findIndex(i => i.id === id)
		if (index !== -1) {
			inventory.value[index] = { ...inventory.value[index], ...updates }
			debouncedSave('inventory')
		}
	}

	function removeInventoryItem(id: string): void {
		inventory.value = inventory.value.filter(i => i.id !== id)
		debouncedSave('inventory')
	}

	function parseQuickInput(input: string): Partial<Ingredient> {
		const normalized = input.trim().toLowerCase()
		const match = normalized.match(/^(\d+(?:[.,]\d+)?)\s*(g|kg|ml|l|cs|cc|pièces?|pcs?)?\s+(.+)$/)
		if (match) {
			const qty = parseFloat(match[1].replace(',', '.'))
			const rawUnit = match[2]?.replace('pièces', 'pièce').replace('pcs', 'pièce') ?? 'pièce'
			const name = match[3].trim()
			return {
				name: name.charAt(0).toUpperCase() + name.slice(1),
				qty,
				unit: rawUnit as IngredientUnit,
				category: guessCategory(name),
			}
		}
		return {
			name: normalized.charAt(0).toUpperCase() + normalized.slice(1),
			qty: 1,
			unit: 'pièce',
			category: 'autre',
		}
	}

	function guessCategory(name: string): IngredientCategory {
		const legumes = ['courgette', 'carotte', 'tomate', 'oignon', 'ail', 'poireau', 'épinard', 'brocoli', 'chou', 'poivron', 'aubergine', 'haricot', 'petits pois', 'champignon', 'salade', 'laitue']
		const fruits = ['pomme', 'poire', 'banane', 'orange', 'citron', 'fraise', 'framboise', 'raisin', 'mangue', 'ananas']
		const viandes = ['poulet', 'bœuf', 'veau', 'porc', 'agneau', 'dinde', 'canard', 'lapin', 'jambon', 'lardons']
		const poissons = ['saumon', 'thon', 'cabillaud', 'dorade', 'truite', 'crevette', 'moule', 'sardine', 'maquereau']
		const feculents = ['pâtes', 'riz', 'pomme de terre', 'lentille', 'pois chiche', 'quinoa', 'pain', 'farine', 'semoule']
		const laitiers = ['lait', 'fromage', 'beurre', 'crème', 'yaourt', 'œuf', 'gruyère', 'parmesan', 'mozzarella']
		const epices = ['sel', 'poivre', 'cumin', 'paprika', 'curry', 'thym', 'romarin', 'basilic', 'persil', 'coriandre']

		const n = name.toLowerCase()
		if (legumes.some(l => n.includes(l))) return 'légume'
		if (fruits.some(f => n.includes(f))) return 'fruit'
		if (viandes.some(v => n.includes(v))) return 'viande'
		if (poissons.some(p => n.includes(p))) return 'poisson'
		if (feculents.some(f => n.includes(f))) return 'féculent'
		if (laitiers.some(l => n.includes(l))) return 'produit laitier'
		if (epices.some(e => n.includes(e))) return 'épice'
		return 'autre'
	}

	// ── ACTIONS — Contraintes ───────────────────

	function updateGlobalConstraints(updates: Partial<Constraints['global']>): void {
		constraints.value.global = { ...constraints.value.global, ...updates }
		debouncedSave('constraints')
	}

	function updateDayConstraint(day: string, updates: Partial<DayConstraint>): void {
		constraints.value.days[day] = { ...constraints.value.days[day], ...updates }
		debouncedSave('constraints')
	}

	function saveConstraintProfile(name: string): void {
		const profile: ConstraintProfile = {
			id: generateId(),
			name,
			global: { ...constraints.value.global },
			days: JSON.parse(JSON.stringify(constraints.value.days)),
		}
		constraints.value.profiles.push(profile)
		debouncedSave('constraints')
	}

	function loadConstraintProfile(profileId: string): void {
		const profile = constraints.value.profiles.find(p => p.id === profileId)
		if (profile) {
			constraints.value.global = { ...profile.global }
			constraints.value.days = JSON.parse(JSON.stringify(profile.days))
			debouncedSave('constraints')
		}
	}

	function deleteConstraintProfile(profileId: string): void {
		constraints.value.profiles = constraints.value.profiles.filter(p => p.id !== profileId)
		debouncedSave('constraints')
	}

	// ── ACTIONS — Loading state ─────────────────

	function setLoading(loading: boolean, message = ''): void {
		isLoading.value = loading
		loadingMessage.value = message
	}

	// ── RETURN ─────────────────────────────────

	return {
		// State
		recipes,
		inventory,
		weekPlan,
		allWeekPlans,
		constraints,
		activeSection,
		selectedRecipeId,
		activeCellSlot,
		isLoading,
		loadingMessage,
		isDataLoaded,

		// Getters
		selectedRecipe,
		fridgeItems,
		pantryItems,
		expiringItems,
		dailyCalories,
		dayStatus,
		cookableRecipes,
		shoppingList,

		// Init
		init,

		// Actions — Navigation
		setActiveSection,
		setActiveCellSlot,
		clearActiveCellSlot,

		// Actions — Recettes
		addRecipe,
		updateRecipe,
		deleteRecipe,
		selectRecipe,

		// Actions — Planning
		assignMeal,
		removeMeal,
		toggleMealLock,
		clearWeek,
		navigateWeek,

		// Actions — Inventaire
		addInventoryItem,
		updateInventoryItem,
		removeInventoryItem,
		parseQuickInput,
		guessCategory,

		// Actions — Contraintes
		updateGlobalConstraints,
		updateDayConstraint,
		saveConstraintProfile,
		loadConstraintProfile,
		deleteConstraintProfile,

		// Actions — Loading
		setLoading,

		// Constantes (pour les composants qui les utilisent via le store)
		DAYS,
		DAYS_FR,
		SLOTS_FR,
		DIET_LABELS,
	}
})
