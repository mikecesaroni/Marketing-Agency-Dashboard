import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import PortalTabs from '../components/PortalTabs'
import PortalSidebar from '../components/PortalSidebar'
import BusinessRevenue from '../components/reports/BusinessRevenue'
import RevenueTracker from '../components/reports/RevenueTracker'
import { mergeBusinessMonth } from '../lib/businessRevenue'
import { mergeRevenueMonth, monthToLog, revenueExample, revenueMonths } from '../lib/clientDashboard'
import { supabase } from '../lib/supabaseClient'

/**
 * A client's revenue tracker, from the private token in their link: what
 * the jobs from their ads were worth, month by month, against what the ads
 * cost. The "Revenue" tab of the client's one link, on the same dark
 * surface as their numbers. The tab reads "Revenue Tracking" (the same day:
 * "make the tab say Revenue Tracking").
 *
 * It was a section at the foot of the Live KPIs page until 2026-11-30
 * ("make revenue tracker its own tab on client facing CRM"): the one thing
 * a client is asked to do each month was the last thing on a long page.
 * Here it is the whole page, one tap from anywhere.
 *
 * The months come through client_dashboard_load, the same read the numbers
 * use, so the two tabs can never disagree. The tracker is the only thing
 * that writes, through client_revenue_save with the token.
 *
 * Above it sits the whole business ("I also want them to be able to track
 * entire business revenue so we can see they are growing", the same day):
 * one total a month and the growth graph drawn from it, read through
 * client_business_revenue_load and saved through client_business_revenue_save.
 * If that read fails the section is left out and the tracker still works.
 */

const AGENCY = 'The Working Class Marketing'

export default function ClientRevenuePage() {
  const { token } = useParams()
  const [data, setData] = useState(undefined)
  const [error, setError] = useState('')
  // The whole-business months and the starting figure. null until they
  // load, and when they cannot be read.
  const [business, setBusiness] = useState(null)

  useEffect(() => {
    let alive = true
    supabase.rpc('client_business_revenue_load', { p_token: token }).then(({ data: row, error: err }) => {
      if (alive && !err && row) setBusiness(row)
    })
    return () => {
      alive = false
    }
  }, [token])

  useEffect(() => {
    let alive = true
    supabase.rpc('client_dashboard_load', { p_token: token }).then(({ data: row, error: err }) => {
      if (!alive) return
      if (err) {
        setError(err.message)
        setData(null)
        return
      }
      setData(row || null)
    })
    return () => {
      alive = false
    }
  }, [token])

  // Dark to the edges on a phone, and the tab named for the client.
  useEffect(() => {
    const was = document.body.style.background
    const title = document.title
    document.body.style.background = '#0d1b23'
    document.title = data?.client?.name ? `Revenue Tracking for ${data.client.name}` : 'Revenue Tracking'
    return () => {
      document.body.style.background = was
      document.title = title
    }
  }, [data])

  // The "what if" under an empty tracker, in their own numbers: the month
  // being asked about, else this month so far.
  // The lead tracker's months, so a month of the whole business can say how
  // much of it came from the ads.
  const leadRows = useMemo(() => (data ? revenueMonths(data.months) : []), [data])

  const example = useMemo(() => {
    if (!data) return ''
    const rows = revenueMonths(data.months)
    const avg = Number(data.avg_job_value) > 0 ? Number(data.avg_job_value) : null
    return revenueExample(monthToLog(rows) || rows.find((r) => r.leads > 0) || null, avg)
  }, [data])

  if (data === undefined) return <div className="min-h-screen bg-[#070b14] p-6 text-sm text-slate-400">Opening your revenue…</div>
  if (data === null)
    return (
      <div className="min-h-screen bg-[#070b14] p-6">
        <div className="mx-auto max-w-md rounded-2xl border border-white/10 bg-[#0f1626] p-6 text-sm text-slate-300">
          This link is not valid or has been replaced. Reply to your weekly email and we will send a fresh one.
          {error && <p className="mt-2 text-xs text-slate-500">{error}</p>}
        </div>
      </div>
    )

  const name = data.client?.name || 'your company'

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-200 lg:pl-64" data-client-revenue>
      {/* One link, several tabs: this is the revenue tab. */}
      <PortalSidebar token={token} active="revenue" name={name} />
      <div className="mx-auto max-w-5xl px-4 pb-6 pt-2 md:px-8 md:pb-8 md:pt-3 lg:pt-6">
        <PortalTabs token={token} active="revenue" dark />
        <header className="mt-5">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#f8f7f5]">
              <img src="/brand/wc-mark.jpg" alt="The Working Class" className="h-10 w-10 object-contain" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-slate-200">{AGENCY}</span>
          </div>
          <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-orange-400">Revenue Tracking</p>
          <h1 className="mt-1 break-words text-2xl font-semibold tracking-tight text-white sm:text-3xl">{name}</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-400">
            Two things, once a month: what the whole business brought in, and what the jobs from our ads were worth. This page shows the business growing and what every ad dollar
            brought back.
          </p>
        </header>

        {business && (
          <div className="mt-6">
            <BusinessRevenue
              months={business.months}
              start={business.start}
              leadRows={leadRows}
              token={token}
              onSaved={(saved) => setBusiness((b) => ({ ...b, months: mergeBusinessMonth(b.months, saved) }))}
            />
          </div>
        )}

        <div className="mt-6">
          <RevenueTracker
            months={data.months}
            token={token}
            example={example}
            onSaved={(saved) => setData((d) => ({ ...d, months: mergeRevenueMonth(d.months, saved) }))}
          />
        </div>

        <footer className="mt-6 px-1 pb-6 text-xs leading-relaxed text-slate-500">
          Only you and our team see these numbers. Questions? Reply to your Monday email and a real person answers.
          <div className="mt-1 text-slate-600">{AGENCY}</div>
        </footer>
      </div>
    </div>
  )
}
