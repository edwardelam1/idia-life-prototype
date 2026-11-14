import { createContext, useContext } from "react";

export const IdentityViewportContext = createContext(false);
export const useIdentityViewport = () => useContext(IdentityViewportContext);