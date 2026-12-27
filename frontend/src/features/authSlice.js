import { createSlice } from "@reduxjs/toolkit";

const authSlice = createSlice({
  name: "auth",
  initialState: { user: null, ready: false },
  reducers: {
    setUser(state, action) {
      state.user = action.payload;
      state.ready = true;
    },
    clearUser(state) {
      state.user = null;
      state.ready = true;
    }
  }
});

export const { setUser, clearUser } = authSlice.actions;
export default authSlice.reducer;
