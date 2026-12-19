/** Clave de localStorage donde se guarda la confirmación 18+. */
export const AGE_GATE_KEY = "age_verified";

/**
 * Script inline que corre ANTES del primer pintado: si el visitante ya confirmó
 * su edad, marca <html data-age-ok> y el CSS oculta el aviso de inmediato. Así
 * quien vuelve no ve un destello negro en cada carga mientras React hidrata.
 */
export const AGE_GATE_BOOTSTRAP = `try{if(localStorage.getItem(${JSON.stringify(
  AGE_GATE_KEY,
)})==="1")document.documentElement.dataset.ageOk="1"}catch(e){}`;
