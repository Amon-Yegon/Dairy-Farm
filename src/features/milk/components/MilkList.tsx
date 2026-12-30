
import { useState, useEffect } from 'react'
import {
  Trash2,
  TrendingUp,
  TrendingDown,
  Minus,
  ShoppingCart,
  Save
} from 'lucide-react'
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Cell
} from 'recharts'
import type { Cow, MilkRecord } from '../../../lib/schemas'
import { Card } from '../../../components/Card'
import { getAllCows } from '../../cows/cowService'
import {
  getAllMilkRecords,
  addMilkRecord,
  deleteMilkRecord
} from '../milkService'
import { addSale } from '../../finances/financeService'
import { useAuth } from '../../auth/AuthContext'
import { supabase } from '../../../lib/supabase'
import MilkRegisterScanner from './MilkRegisterScanner'

type Session = 'am' | 'midday' | 'pm'

type DailyEntries = Record<string, Record<Session, string>>

const sessions: { key: Session; label: string }[] = [
  { key: 'am', label: 'Morning' },
  { key: 'midday', label: 'Midday' },
  { key: 'pm', label: 'Evening' }
]

const emptySessions = (): Record<Session, string> => ({
  am: '',
  midday: '',
  pm: ''
})

export function MilkList() {
  const { profile } = useAuth()

  const farmId = profile?.farmId || ''
  const userName = profile?.name || 'Unknown'
  const isOwner = profile?.role === 'owner' || profile?.role === 'manager'

  const [records, setRecords] = useState<MilkRecord[]>([])
  const [cows, setCows] = useState<Cow[]>([])
  const [users, setUsers] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const [showSaleForm, setShowSaleForm] = useState(false)
  const [showScanner, setShowScanner] = useState(false)

  const [view, setView] = useState<'daily' | 'weekly' | 'monthly'>('daily')

  const [entryDate, setEntryDate] = useState(
    new Date().toISOString().slice(0, 10)
  )

  const [selectedRecorder, setSelectedRecorder] = useState('')

  const [dailyEntries, setDailyEntries] = useState<DailyEntries>({})

  const [saleForm, setSaleForm] = useState({
    date: new Date().toISOString().slice(0, 10),
    litres: '',
    pricePerLitre: '',
    buyer: ''
  })

  useEffect(() => {
    if (profile && !selectedRecorder) {
      setSelectedRecorder(
        `${profile.workerNumber || 'N/A'} - ${profile.name}`
      )
    }
  }, [profile, selectedRecorder])

  const loadData = async () => {
    if (!farmId) {
      setLoading(false)
      return
    }

    try {
      setLoading(true)

      const [recordsData, cowsData, usersData] = await Promise.all([
        getAllMilkRecords(farmId),
        getAllCows(farmId),
        supabase
          .from('profiles')
          .select('id, name, worker_number')
          .eq('farm_id', farmId)
      ])

      setRecords(recordsData)
      setCows(cowsData)

      if (usersData.data) {
        setUsers(usersData.data)
      }
    } catch (err) {
      console.error('Error loading milk data:', err)
      alert('Could not load milk records. Please refresh and try again.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [farmId])

  // Load existing records into the daily table when the date changes.
  useEffect(() => {
    const entries: DailyEntries = {}

    cows.forEach(cow => {
      entries[cow.id] = emptySessions()
    })

    records
      .filter(record => record.date === entryDate)
      .forEach(record => {
        if (!entries[record.cowId]) {
          entries[record.cowId] = emptySessions()
        }

        entries[record.cowId][record.session] =
          String(record.litres)
      })

    setDailyEntries(entries)
  }, [records, cows, entryDate])

  const handleEntryChange = (
    cowId: string,
    session: Session,
    value: string
  ) => {
    setDailyEntries(previous => ({
      ...previous,
      [cowId]: {
        ...(previous[cowId] || emptySessions()),
        [session]: value
      }
    }))
  }

  const handleScannerApply = (entries: DailyEntries) => {
    setDailyEntries(previous => {
      const updated = { ...previous }

      Object.entries(entries).forEach(([cowId, values]) => {
        updated[cowId] = {
          ...(updated[cowId] || emptySessions()),
          ...values
        }
      })

      return updated
    })

    setShowScanner(false)

    alert(
      'Reviewed quantities transferred to the daily table. Check them before saving.'
    )
  }

  const getDailyTotal = (cowId: string) => {
    const values = dailyEntries[cowId] || emptySessions()

    return sessions.reduce(
      (total, session) =>
        total + (Number(values[session.key]) || 0),
      0
    )
  }

  const getSessionTotal = (session: Session) => {
    return cows.reduce((total, cow) => {
      const value = dailyEntries[cow.id]?.[session] || ''
      return total + (Number(value) || 0)
    }, 0)
  }

  const dailyTotal = cows.reduce(
    (total, cow) => total + getDailyTotal(cow.id),
    0
  )

  const handleSaveDaily = async () => {
    if (!farmId) {
      alert('Farm information is missing. Please sign in again.')
      return
    }

    if (!selectedRecorder) {
      alert('Please select the staff member recording the milk.')
      return
    }

    try {
      setSaving(true)

      let savedCount = 0

      for (const cow of cows) {
        for (const session of sessions) {
          const rawValue =
            dailyEntries[cow.id]?.[session.key] ?? ''

          if (rawValue.trim() === '') continue

          const litres = Number(rawValue)

          if (!Number.isFinite(litres) || litres < 0) {
            throw new Error(
              `Enter a valid litre amount for ${cow.name || cow.tagId}.`
            )
          }

          const existingRecord = records.find(
            record =>
              record.cowId === cow.id &&
              record.date === entryDate &&
              record.session === session.key
          )

          if (existingRecord) {
            const { error } = await supabase
              .from('milk_records')
              .update({
                litres,
                recorded_by: selectedRecorder
              })
              .eq('id', existingRecord.id)

            if (error) throw error
          } else {
            if (litres === 0) continue

            await addMilkRecord({
              id: crypto.randomUUID(),
              farmId,
              cowId: cow.id,
              date: entryDate,
              session: session.key,
              litres,
              recordedBy: selectedRecorder,
              createdAt: new Date()
            })
          }

          savedCount++
        }
      }

      if (savedCount === 0) {
        alert('Enter at least one milk amount before saving.')
        return
      }

      await loadData()
      alert(`${savedCount} milk entries saved successfully.`)
    } catch (err) {
      console.error('Error saving daily milk:', err)

      alert(
        err instanceof Error
          ? err.message
          : 'Failed to save milk entries.'
      )
    } finally {
      setSaving(false)
    }
  }

  const handleSaleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()

    if (!farmId) return

    try {
      await addSale({
        farmId,
        date: saleForm.date,
        litres: Number(saleForm.litres),
        pricePerLitre: Number(saleForm.pricePerLitre),
        buyer: saleForm.buyer || undefined,
        status: isOwner ? 'approved' : 'pending',
        createdByName: userName
      })

      alert(
        isOwner
          ? 'Sale recorded successfully.'
          : 'Sale submitted for Owner approval.'
      )

      setSaleForm({
        date: new Date().toISOString().slice(0, 10),
        litres: '',
        pricePerLitre: '',
        buyer: ''
      })

      setShowSaleForm(false)
    } catch (err) {
      console.error('SUPABASE SALE ERROR:', err)
      alert('Failed to record sale. Please try again.')
    }
  }

  const handleDelete = async (id: string) => {
    if (window.confirm('Delete this milk record?')) {
      try {
        await deleteMilkRecord(id)
        await loadData()
      } catch (err) {
        console.error('Error deleting milk record:', err)
        alert('Could not delete this record.')
      }
    }
  }

  // Prepare production chart data.
  const groupedData = records.reduce((acc, record) => {
    let key = ''
    const date = new Date(record.date)

    if (view === 'daily') {
      key = record.date
    } else if (view === 'weekly') {
      const firstDayOfYear = new Date(date.getFullYear(), 0, 1)
      const pastDaysOfYear =
        (date.getTime() - firstDayOfYear.getTime()) / 86400000

      key = `W${Math.ceil(
        (pastDaysOfYear + firstDayOfYear.getDay() + 1) / 7
      )}`
    } else {
      key = date.toLocaleString('default', {
        month: 'short',
        year: '2-digit'
      })
    }

    acc[key] = (acc[key] || 0) + record.litres

    return acc
  }, {} as Record<string, number>)

  let chartData = Object.entries(groupedData).map(
    ([label, litres]) => ({
      label: view === 'daily' ? label.slice(5) : label,
      litres
    })
  )

  if (view === 'daily') {
    chartData.sort((a, b) => a.label.localeCompare(b.label))
  } else if (view === 'monthly') {
    chartData.sort(
      (a, b) =>
        new Date(a.label.replace(' ', ' 1, ')).getTime() -
        new Date(b.label.replace(' ', ' 1, ')).getTime()
    )
  } else {
    chartData.sort(
      (a, b) =>
        parseInt(a.label.replace('W', '')) -
        parseInt(b.label.replace('W', ''))
    )
  }

  chartData = chartData.slice(-7)

  let trendPercentage = 0
  let absoluteDiff = 0

  if (chartData.length >= 2) {
    const currentTotal = chartData[chartData.length - 1].litres
    const previousTotal = chartData[chartData.length - 2].litres

    absoluteDiff = currentTotal - previousTotal

    if (previousTotal > 0) {
      trendPercentage = (absoluteDiff / previousTotal) * 100
    }
  }

  const viewTotal = chartData.reduce(
    (sum, item) => sum + item.litres,
    0
  )

  const periodWord =
    view === 'daily'
      ? 'day'
      : view === 'weekly'
        ? 'week'
        : 'month'

  if (loading) {
    return (
      <div className="p-8 text-slate-500">
        Loading milk records...
      </div>
    )
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">

      {/* Page heading */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-sm uppercase tracking-[0.2em] text-orange-600 font-bold">
            Production
          </p>

          <h3 className="mt-1 text-3xl font-bold text-slate-900">
            Milk Records
          </h3>

          <p className="text-sm text-slate-500 mt-1">
            Record daily production for every cow.
          </p>
        </div>

        <button
          onClick={() => setShowSaleForm(!showSaleForm)}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-700 transition-colors"
        >
          <ShoppingCart size={16} />
          Record Sale
        </button>
      </div>

      {/* Sale form */}
      {showSaleForm && (
        <Card className="p-5 border-emerald-200 bg-emerald-50/50">
          <h4 className="text-lg font-semibold mb-4 text-emerald-900">
            Record End of Day Sale
          </h4>

          <form
            onSubmit={handleSaleSubmit}
            className="grid gap-4 md:grid-cols-4"
          >
            <label className="text-sm text-slate-700">
              <span className="mb-1 block font-medium">Date</span>
              <input
                type="date"
                value={saleForm.date}
                onChange={e =>
                  setSaleForm({
                    ...saleForm,
                    date: e.target.value
                  })
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
                required
              />
            </label>

            <label className="text-sm text-slate-700">
              <span className="mb-1 block font-medium">
                Total Litres Sold
              </span>
              <input
                type="number"
                min="0"
                step="0.1"
                value={saleForm.litres}
                onChange={e =>
                  setSaleForm({
                    ...saleForm,
                    litres: e.target.value
                  })
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
                required
              />
            </label>

            <label className="text-sm text-slate-700">
              <span className="mb-1 block font-medium">
                Price / Litre (KSH)
              </span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={saleForm.pricePerLitre}
                onChange={e =>
                  setSaleForm({
                    ...saleForm,
                    pricePerLitre: e.target.value
                  })
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
                required
              />
            </label>

            <label className="text-sm text-slate-700">
              <span className="mb-1 block font-medium">
                Buyer / Notes
              </span>
              <input
                value={saleForm.buyer}
                onChange={e =>
                  setSaleForm({
                    ...saleForm,
                    buyer: e.target.value
                  })
                }
                placeholder="e.g. Brookside"
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </label>

            <div className="md:col-span-4 bg-white p-3 rounded-xl border border-emerald-100 flex items-center justify-between">
              <p className="text-sm text-slate-600">
                Signed off by:{' '}
                <span className="font-bold text-slate-800">
                  {userName}
                </span>
              </p>

              <button
                type="submit"
                className="rounded-xl bg-emerald-600 px-6 py-2 text-white hover:bg-emerald-700"
              >
                Submit Sale
              </button>
            </div>
          </form>
        </Card>
      )}

      {/* Scanner */}
      {showScanner && (
        <MilkRegisterScanner
          cows={cows}
          onClose={() => setShowScanner(false)}
          onApply={handleScannerApply}
        />
      )}

      {/* Daily milk entry table */}
      <Card className="p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
          <div>
            <h4 className="text-xl font-bold text-slate-900">
              Daily Milk Entry
            </h4>

            <p className="text-sm text-slate-500 mt-1">
              Enter the litres collected from each cow per session.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={() => setShowScanner(true)}
              className="rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white hover:bg-slate-700"
            >
              Scan Paper Register
            </button>

            <label className="text-sm text-slate-700">
              <span className="mb-1 block font-medium">
                Production date
              </span>

              <input
                type="date"
                value={entryDate}
                onChange={e => setEntryDate(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-2 w-full"
              />
            </label>
          </div>
        </div>

        <div className="mb-5">
          <label className="text-sm text-slate-700">
            <span className="mb-1 block font-medium">
              Recorded by
            </span>

            <select
              value={selectedRecorder}
              onChange={e => setSelectedRecorder(e.target.value)}
              className="w-full sm:max-w-sm rounded-xl border border-slate-300 px-3 py-2"
              required
            >
              <option value="">Select staff member...</option>

              {users.map(user => (
                <option
                  key={user.id}
                  value={`${user.worker_number || 'N/A'} - ${user.name}`}
                >
                  {user.worker_number || 'N/A'} - {user.name}
                </option>
              ))}

              {selectedRecorder &&
                !users.some(
                  user =>
                    `${user.worker_number || 'N/A'} - ${user.name}` ===
                    selectedRecorder
                ) && (
                  <option value={selectedRecorder}>
                    {selectedRecorder}
                  </option>
                )}
            </select>
          </label>
        </div>

        {cows.length === 0 ? (
          <div className="rounded-xl bg-slate-50 p-6 text-center">
            <p className="font-semibold text-slate-700">
              No cows registered yet.
            </p>
            <p className="text-sm text-slate-500 mt-1">
              Register cows before entering milk production.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-slate-700">
                  <tr>
                    <th className="px-4 py-4 font-semibold">
                      Cow
                    </th>

                    <th className="px-4 py-4 font-semibold">
                      Morning (L)
                    </th>

                    <th className="px-4 py-4 font-semibold">
                      Midday (L)
                    </th>

                    <th className="px-4 py-4 font-semibold">
                      Evening (L)
                    </th>

                    <th className="px-4 py-4 font-semibold text-right">
                      Total (L)
                    </th>
                  </tr>
                </thead>

                <tbody>
                  {cows.map(cow => (
                    <tr
                      key={cow.id}
                      className="border-t border-slate-100 hover:bg-slate-50"
                    >
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-800">
                          {cow.name || cow.tagId}
                        </p>
                        <p className="text-xs text-slate-500">
                          {cow.tagId}
                        </p>
                      </td>

                      {sessions.map(session => (
                        <td
                          key={session.key}
                          className="px-4 py-3"
                        >
                          <input
                            type="number"
                            min="0"
                            step="0.1"
                            placeholder="0.0"
                            value={
                              dailyEntries[cow.id]?.[session.key] ?? ''
                            }
                            onChange={e =>
                              handleEntryChange(
                                cow.id,
                                session.key,
                                e.target.value
                              )
                            }
                            className="w-24 rounded-lg border border-slate-300 px-3 py-2 focus:border-orange-500 focus:outline-none"
                          />
                        </td>
                      ))}

                      <td className="px-4 py-3 text-right font-bold text-orange-600">
                        {getDailyTotal(cow.id).toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>

                <tfoot className="bg-orange-50 border-t border-orange-100">
                  <tr>
                    <td className="px-4 py-4 font-bold text-slate-800">
                      Session totals
                    </td>

                    {sessions.map(session => (
                      <td
                        key={session.key}
                        className="px-4 py-4 font-bold text-orange-700"
                      >
                        {getSessionTotal(session.key).toFixed(1)} L
                      </td>
                    ))}

                    <td className="px-4 py-4 text-right font-bold text-orange-700">
                      {dailyTotal.toFixed(1)} L
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Mobile-friendly cow entry cards */}
            <div className="md:hidden space-y-3">
              {cows.map(cow => (
                <div
                  key={cow.id}
                  className="rounded-xl border border-slate-200 p-3"
                >
                  <div className="flex justify-between items-center mb-3">
                    <div>
                      <p className="font-bold text-slate-800">
                        {cow.name || cow.tagId}
                      </p>
                      <p className="text-xs text-slate-500">
                        {cow.tagId}
                      </p>
                    </div>

                    <p className="font-bold text-orange-600">
                      {getDailyTotal(cow.id).toFixed(1)} L
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {sessions.map(session => (
                      <label
                        key={session.key}
                        className="text-xs text-slate-600"
                      >
                        <span className="block mb-1 font-semibold">
                          {session.label}
                        </span>

                        <input
                          type="number"
                          min="0"
                          step="0.1"
                          placeholder="0.0"
                          value={
                            dailyEntries[cow.id]?.[session.key] ?? ''
                          }
                          onChange={e =>
                            handleEntryChange(
                              cow.id,
                              session.key,
                              e.target.value
                            )
                          }
                          className="w-full min-w-0 rounded-lg border border-slate-300 px-2 py-2 text-sm focus:border-orange-500 focus:outline-none"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              ))}

              <div className="rounded-xl bg-orange-50 p-4 space-y-2">
                {sessions.map(session => (
                  <div
                    key={session.key}
                    className="flex justify-between text-sm"
                  >
                    <span className="text-slate-600">
                      {session.label} total
                    </span>

                    <span className="font-semibold text-slate-800">
                      {getSessionTotal(session.key).toFixed(1)} L
                    </span>
                  </div>
                ))}

                <div className="border-t border-orange-200 pt-2 flex justify-between font-bold">
                  <span>Daily total</span>
                  <span className="text-orange-700">
                    {dailyTotal.toFixed(1)} L
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-5 flex flex-col sm:flex-row items-center justify-between gap-3">
              <div>
                <p className="text-sm text-slate-500">
                  Total production for {entryDate}
                </p>

                <p className="text-2xl font-bold text-orange-600">
                  {dailyTotal.toFixed(1)} litres
                </p>
              </div>

              <button
                onClick={handleSaveDaily}
                disabled={saving}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-orange-600 px-6 py-3 font-semibold text-white hover:bg-orange-700 disabled:opacity-60"
              >
                <Save size={18} />
                {saving ? 'Saving...' : 'Save All Entries'}
              </button>
            </div>
          </>
        )}
      </Card>

      {/* Production chart */}
      <div className="grid gap-4 md:grid-cols-3">
        <Card className="md:col-span-2 p-6 bg-white rounded-3xl shadow-sm border border-slate-100">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-4">
            <h3 className="text-lg font-bold text-slate-800">
              Production Trend
            </h3>

            <div className="flex bg-slate-100 p-1 rounded-xl w-full sm:w-auto">
              {(['daily', 'weekly', 'monthly'] as const).map(v => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  className={`flex-1 sm:flex-none px-4 py-1.5 text-sm font-semibold rounded-lg capitalize transition-all ${
                    view === v
                      ? 'bg-white shadow-sm text-orange-600'
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>

          <div className="h-56 w-full">
            {chartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={chartData}
                  margin={{
                    top: 10,
                    right: 10,
                    left: -20,
                    bottom: 0
                  }}
                >
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#64748b', fontSize: 12 }}
                  />

                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#64748b', fontSize: 12 }}
                  />

                  <Tooltip
                    cursor={{ fill: '#f8fafc' }}
                    contentStyle={{
                      borderRadius: '12px',
                      border: 'none',
                      boxShadow:
                        '0 4px 6px -1px rgb(0 0 0 / 0.1)'
                    }}
                  />

                  <Bar
                    dataKey="litres"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={50}
                  >
                    {chartData.map((_, index) => (
                      <Cell
                        key={`cell-${index}`}
                        fill={
                          index === chartData.length - 1
                            ? '#ea580c'
                            : '#fdba74'
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-slate-400">
                Not enough data to display chart.
              </div>
            )}
          </div>
        </Card>

        {/* Total yield */}
        <div className="p-6 bg-[#0a2e23] rounded-3xl flex flex-col justify-center text-white relative overflow-hidden shadow-lg shadow-emerald-900/20">
          <p className="text-slate-300 font-semibold text-sm">
            Total Yield
          </p>

          <div className="flex items-baseline gap-1 mt-1">
            <p className="text-5xl font-bold">
              {viewTotal.toFixed(1)}
            </p>
            <span className="text-xl font-medium text-slate-400">
              L
            </span>
          </div>

          <p className="text-sm text-slate-400 mt-2">
            Last 7 {periodWord} periods
          </p>

          {chartData.length >= 2 && (
            <div className="mt-6 pt-6 border-t border-white/10 flex items-center gap-3">
              <div
                className={`p-2 rounded-xl ${
                  trendPercentage >= 0
                    ? 'bg-emerald-500/20 text-emerald-400'
                    : 'bg-red-500/20 text-red-400'
                }`}
              >
                {trendPercentage > 0 ? (
                  <TrendingUp size={24} />
                ) : trendPercentage < 0 ? (
                  <TrendingDown size={24} />
                ) : (
                  <Minus size={24} />
                )}
              </div>

              <div>
                <p
                  className={`font-bold text-lg flex gap-2 items-center ${
                    trendPercentage >= 0
                      ? 'text-emerald-400'
                      : 'text-red-400'
                  }`}
                >
                  {absoluteDiff > 0 ? '+' : ''}
                  {absoluteDiff.toFixed(1)} L

                  <span className="text-sm font-medium opacity-80">
                    ({Math.abs(trendPercentage).toFixed(1)}%)
                  </span>
                </p>

                <p className="text-xs text-slate-400 font-medium">
                  vs previous {periodWord}
                </p>
              </div>
            </div>
          )}

          <div className="absolute -bottom-10 -right-10 w-32 h-32 bg-orange-500/20 rounded-full blur-2xl pointer-events-none" />
        </div>
      </div>

      {/* Milk records history */}
      <Card className="overflow-hidden hidden md:block">
        <div className="p-5 border-b border-slate-100">
          <h3 className="font-bold text-slate-800">
            Milk Records History
          </h3>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th className="px-6 py-3 font-semibold">Date</th>
                <th className="px-6 py-3 font-semibold">Cow</th>
                <th className="px-6 py-3 font-semibold">Session</th>
                <th className="px-6 py-3 font-semibold">Litres</th>
                <th className="px-6 py-3 font-semibold">Recorded by</th>
                <th className="px-6 py-3 font-semibold">Action</th>
              </tr>
            </thead>

            <tbody>
              {records.map(record => {
                const cow = cows.find(
                  item => item.id === record.cowId
                )

                return (
                  <tr
                    key={record.id}
                    className="border-t border-slate-100 hover:bg-slate-50"
                  >
                    <td className="px-6 py-3">
                      {record.date}
                    </td>

                    <td className="px-6 py-3 font-medium">
                      {cow?.name || cow?.tagId || 'Unknown'}
                    </td>

                    <td className="px-6 py-3 uppercase text-slate-500">
                      {record.session}
                    </td>

                    <td className="px-6 py-3 font-bold text-orange-600">
                      {record.litres} L
                    </td>

                    <td className="px-6 py-3">
                      {record.recordedBy}
                    </td>

                    <td className="px-6 py-3">
                      <button
                        onClick={() => handleDelete(record.id)}
                        className="text-red-500 hover:text-red-700"
                        title="Delete record"
                      >
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {records.length === 0 && (
          <p className="p-6 text-center text-slate-500">
            No milk records found.
          </p>
        )}
      </Card>

      {/* Mobile milk records history */}
      <div className="md:hidden space-y-4">
        <h3 className="font-bold text-slate-800">
          Milk Records History
        </h3>

        {records.map(record => {
          const cow = cows.find(
            item => item.id === record.cowId
          )

          return (
            <Card
              key={record.id}
              className="p-4 flex flex-col gap-2"
            >
              <div className="flex justify-between items-start">
                <div>
                  <p className="font-bold text-slate-800">
                    {cow?.name || cow?.tagId || 'Unknown Cow'}
                  </p>

                  <p className="text-sm text-slate-500">
                    {record.date} • {record.session.toUpperCase()}
                  </p>
                </div>

                <span className="font-bold text-orange-600 text-lg">
                  {record.litres} L
                </span>
              </div>

              <div className="flex justify-between items-center border-t border-slate-100 pt-2 mt-1">
                <p className="text-xs text-slate-500">
                  By: {record.recordedBy}
                </p>

                <button
                  onClick={() => handleDelete(record.id)}
                  className="text-red-500 p-2 bg-red-50 rounded-lg"
                  title="Delete record"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </Card>
          )
        })}

        {records.length === 0 && (
          <p className="text-center text-slate-500 py-5">
            No milk records found.
          </p>
        )}
      </div>
    </div>
  )
}
