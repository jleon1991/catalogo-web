// Modo referencia (catálogo con más de 11 min): las tarjetas y vistas lo leen sin suscribirse a
// todo el estado del catálogo (solo se vuelven a pintar cuando cambia el modo).
import { createContext, useContext } from "react";

export const ReferenceContext = createContext(false);
export const useReferenceMode = () => useContext(ReferenceContext);
