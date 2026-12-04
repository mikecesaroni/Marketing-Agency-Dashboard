// The 90-day roadmap PDF, for the app and for Node: the drawing
// (roadmapPdfCore.js) handed React and the PDF library.
//
// The library (@react-pdf/renderer) is heavy, so the app only loads this
// file when somebody asks for a PDF (roadmapPdfDownload.js).
// scripts/check-roadmap.mjs renders a real PDF from it in Node.

import { createElement } from 'react'
import { Circle, Document, Font, Image, Page, Path, Svg, Text, View } from '@react-pdf/renderer'
import { createRoadmapPdf, phaseScale, roadmapFileName, stepHeight } from './roadmapPdfCore.js'

export const { roadmapDocument } = createRoadmapPdf(createElement, { Circle, Document, Font, Image, Page, Path, Svg, Text, View })
export { phaseScale, roadmapFileName, stepHeight }
