import type { IrrigationApi } from "../types";
import { mockApi } from "./mock";
import { httpApi } from "./http";

// Data perangkat berasal dari backend. Simulasi hanya aktif bila dipilih secara eksplisit.
export const isMock = import.meta.env.VITE_API_MODE === "mock";
export const api: IrrigationApi = isMock ? mockApi : httpApi;
