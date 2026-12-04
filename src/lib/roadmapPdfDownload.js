// The 90-day roadmap PDF, made in the browser and handed to the person as a
// file. The PDF library is heavy and only this button needs it, so it and
// the document (roadmapPdf.js) are loaded here, on the click, and stay out
// of every other page's load.

/** Makes the PDF for a roadmap and downloads it. Returns { name, size } of the file. */
export async function downloadRoadmapPdf(roadmap, { prepared = '' } = {}) {
  const [{ pdf }, { roadmapDocument, roadmapFileName }] = await Promise.all([import('@react-pdf/renderer'), import('./roadmapPdf.js')])
  // The fonts and the mark are files of this site (public/fonts, public/brand).
  const at = (path) => new URL(path, window.location.origin).href
  const doc = roadmapDocument({
    roadmap,
    fonts: { anton: at('/fonts/anton-400.woff'), regular: at('/fonts/dm-sans-400.woff'), medium: at('/fonts/dm-sans-500.woff'), bold: at('/fonts/dm-sans-700.woff') },
    logo: at('/brand/wc-mark.jpg'),
    prepared,
  })
  const blob = await pdf(doc).toBlob()
  const name = roadmapFileName(roadmap.name)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
  return { name, size: blob.size }
}
