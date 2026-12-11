import AbstractService from './abstractService'

export type FridgeflowDataType = 'recipes' | 'inventory' | 'weekplans' | 'constraints'

export default class FridgeflowService extends AbstractService<never> {
	constructor() {
		super({})
	}

	async getData(type: FridgeflowDataType): Promise<string> {
		const response = await this.http.get<{ data: string }>(`/fridgeflow/${type}`)
		return response.data.data ?? ''
	}

	async putData(type: FridgeflowDataType, data: unknown): Promise<void> {
		await this.http.put(`/fridgeflow/${type}`, { data: JSON.stringify(data) })
	}
}
