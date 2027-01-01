// sunDisc.js — a tiny shared handle so the post-processing composer can find
// the sun billboard that World.jsx puts in the sky.
//
// God rays need the screen-space position of the sun, which postprocessing
// obtains from an actual mesh in the scene. Rather than threading a ref through
// React context across the Canvas boundary, World.jsx stores its sun mesh here
// and PostFX.jsx reads it when it builds the GodRays effect.

export const sunDisc = { mesh: null }
