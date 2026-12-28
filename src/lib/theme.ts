export const THEME_KEY = "baku-theme";

/** Runs before the first paint, so a saved light theme never starts as a dark flash. Dark is the default. */
export const THEME_SCRIPT = `(function(){try{if(localStorage.getItem("${THEME_KEY}")==="light")document.documentElement.classList.remove("dark")}catch(e){}})()`;
