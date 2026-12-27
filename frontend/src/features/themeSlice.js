import { createSlice } from "@reduxjs/toolkit";

const themeSlice = createSlice({
  name: "theme",
  initialState: { mode: localStorage.getItem("nexora-theme") || "dark" },
  reducers: {
    setTheme(state, action) {
      state.mode = action.payload === "light" ? "light" : "dark";
      localStorage.setItem("nexora-theme", state.mode);
    }
  }
});

export const { setTheme } = themeSlice.actions;
export default themeSlice.reducer;
