
import { useEffect, useRef, useState } from 'react'
import { createWorker } from 'tesseract.js'
import type { Cow } from '../../../lib/schemas'

type Session = 'am' | 'midday' | 'pm'

type ScannerEntries = Record<
  string,
  Record<Session, string>
>

type Props = {
  cows: Cow[]
  onApply: (entries: ScannerEntries) => void
  onClose: () => void
}

const sessions: {
  key: Session
  label: string
}[] = [
  { key: 'am', label: 'Morning' },
  { key: 'midday', label: 'Midday' },
  { key: 'pm', label: 'Evening' }
]

async function prepareImageForOCR(file: File): Promise<Blob> {
  const imageUrl = URL.createObjectURL(file)

  try {
    const image = new Image()

    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(
        new Error('Could not open the photograph.')
      )
      image.src = imageUrl
    })

    const maxDimension = 2600
    const scale = Math.min(
      2,
      maxDimension / Math.max(image.width, image.height)
    )

    const canvas = document.createElement('canvas')
    canvas.width = Math.round(image.width * scale)
    canvas.height = Math.round(image.height * scale)

    const context = canvas.getContext('2d')

    if (!context) {
      throw new Error('Could not prepare the photograph.')
    }

    context.drawImage(
      image,
      0,
      0,
      canvas.width,
      canvas.height
    )

    const imageData = context.getImageData(
      0,
      0,
      canvas.width,
      canvas.height
    )

    const pixels = imageData.data

    for (let i = 0; i < pixels.length; i += 4) {
      const red = pixels[i]
      const green = pixels[i + 1]
      const blue = pixels[i + 2]

      const gray =
        0.299 * red +
        0.587 * green +
        0.114 * blue

      const contrast = 1.3

      const enhanced = Math.max(
        0,
        Math.min(
          255,
          (gray - 128) * contrast + 128
        )
      )

      pixels[i] = enhanced
      pixels[i + 1] = enhanced
      pixels[i + 2] = enhanced
    }

    context.putImageData(imageData, 0, 0)

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        result => {
          if (result) resolve(result)
          else reject(new Error('Image processing failed.'))
        },
        'image/png'
      )
    })
  } finally {
    URL.revokeObjectURL(imageUrl)
  }
}

export default function MilkRegisterScanner({
  cows,
  onApply,
  onClose
}: Props) {
  const [file, setFile] = useState<File | null>(null)
  const [image, setImage] = useState('')
  const [ocrText, setOcrText] = useState('')
  const [entries, setEntries] = useState<ScannerEntries>({})
  const [scanning, setScanning] = useState(false)
  const [progress, setProgress] = useState(0)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const initial: ScannerEntries = {}

    cows.forEach(cow => {
      initial[cow.id] = {
        am: '',
        midday: '',
        pm: ''
      }
    })

    setEntries(initial)
  }, [cows])

  useEffect(() => {
    return () => {
      if (image) {
        URL.revokeObjectURL(image)
      }
    }
  }, [image])

  const selectImage = (selected?: File) => {
    if (!selected) return

    if (!selected.type.startsWith('image/')) {
      setError('Please select an image.')
      return
    }

    setFile(selected)
    setImage(URL.createObjectURL(selected))
    setOcrText('')
    setProgress(0)
    setStatus('')
    setError('')
  }

  const updateEntry = (
    cowId: string,
    session: Session,
    value: string
  ) => {
    setEntries(previous => ({
      ...previous,
      [cowId]: {
        ...(previous[cowId] || {
          am: '',
          midday: '',
          pm: ''
        }),
        [session]: value
      }
    }))
  }

  const scanImage = async () => {
    if (!file) {
      setError('Please take or upload a register photograph.')
      return
    }

    setScanning(true)
    setError('')
    setOcrText('')
    setProgress(0)
    setStatus('Enhancing photograph...')

    let worker: Awaited<ReturnType<typeof createWorker>> | null = null

    try {
      const enhancedImage = await prepareImageForOCR(file)

      setStatus('Loading recognition engine...')

      worker = await createWorker('eng', 1, {
        logger: message => {
          if (message.status === 'recognizing text') {
            setStatus('Recognising register text...')
            setProgress(
              Math.round(message.progress * 100)
            )
          } else if (
            message.status === 'loading language traineddata'
          ) {
            setStatus('Loading English recognition data...')
          } else if (
            message.status === 'initializing tesseract'
          ) {
            setStatus('Starting recognition engine...')
          }
        }
      })

      // Use Tesseract's default page recognition mode.
      await worker.setParameters({
        preserve_interword_spaces: '1'
      })

      setStatus('Reading enhanced photograph...')

      const result = await worker.recognize(enhancedImage)

      setOcrText(result.data.text)
      setProgress(100)
      setStatus('Recognition complete. Please review the results.')
    } catch (err) {
      console.error('Milk register scanning error:', err)

      setError(
        err instanceof Error
          ? err.message
          : 'Could not scan this photograph. Try a clearer image.'
      )

      setStatus('')
    } finally {
      if (worker) {
        try {
          await worker.terminate()
        } catch (terminateError) {
          console.error('Could not stop OCR worker:', terminateError)
        }
      }

      setScanning(false)
    }
  }

  const applyEntries = () => {
    const hasValues = Object.values(entries).some(
      row =>
        row.am.trim() !== '' ||
        row.midday.trim() !== '' ||
        row.pm.trim() !== ''
    )

    if (!hasValues) {
      setError('Enter at least one milk quantity.')
      return
    }

    for (const cow of cows) {
      const row = entries[cow.id]

      if (!row) continue

      for (const session of sessions) {
        const value = row[session.key].trim()

        if (value === '') continue

        const litres = Number(value)

        if (!Number.isFinite(litres) || litres < 0) {
          setError(
            `Check the ${session.label} quantity for ${cow.name || cow.tagId}.`
          )
          return
        }
      }
    }

    onApply(entries)
  }

  const clearImage = () => {
    setFile(null)
    setImage('')
    setOcrText('')
    setProgress(0)
    setStatus('')
    setError('')

    if (inputRef.current) {
      inputRef.current.value = ''
    }
  }

  return (
    <div className="rounded-2xl border border-orange-200 bg-white p-4 sm:p-6 space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold text-slate-900">
            Milk Register Scanner
          </h3>

          <p className="mt-1 text-sm text-slate-500">
            Photograph your paper register and review the quantities.
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
        >
          Close
        </button>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={event =>
          selectImage(event.target.files?.[0])
        }
        className="hidden"
      />

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="rounded-xl bg-orange-600 px-4 py-3 font-semibold text-white hover:bg-orange-700"
        >
          Take Photo / Upload Register
        </button>

        {file && (
          <button
            type="button"
            onClick={clearImage}
            className="rounded-xl border border-slate-300 px-4 py-3 font-semibold text-slate-700"
          >
            Clear Photo
          </button>
        )}
      </div>

      {image && (
        <div className="space-y-3">
          <p className="font-semibold text-slate-700">
            Register photograph
          </p>

          <img
            src={image}
            alt="Milk register"
            className="max-h-80 w-full rounded-xl border border-slate-200 object-contain"
          />

          <button
            type="button"
            onClick={scanImage}
            disabled={scanning}
            className="w-full rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white disabled:opacity-50"
          >
            {scanning ? 'Scanning...' : 'Recognise Register Text'}
          </button>
        </div>
      )}

      {scanning && (
        <div className="space-y-2">
          <p className="text-sm text-slate-600">
            {status} {progress}%
          </p>

          <div className="h-2 overflow-hidden rounded-full bg-slate-200">
            <div
              className="h-full rounded-full bg-orange-500 transition-all"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}

      {!scanning && status && (
        <p className="text-sm text-emerald-700">
          {status}
        </p>
      )}

      {ocrText && (
        <div className="space-y-2">
          <h4 className="font-bold text-slate-800">
            Text recognised from photograph
          </h4>

          <p className="text-sm text-slate-500">
            Check the recognised text against the photograph.
            Handwriting and decimal points may be recognised incorrectly.
          </p>

          <textarea
            value={ocrText}
            onChange={event => setOcrText(event.target.value)}
            rows={7}
            className="w-full rounded-xl border border-slate-300 p-3 text-sm"
          />
        </div>
      )}

      <div className="space-y-3">
        <div>
          <h4 className="font-bold text-slate-900">
            Review Milk Quantities
          </h4>

          <p className="text-sm text-slate-500">
            Check the photograph and enter the correct figures below.
            These entries will be transferred to your daily milk table.
          </p>
        </div>

        {cows.length === 0 ? (
          <p className="rounded-xl bg-slate-50 p-4 text-slate-600">
            No registered cows were found.
          </p>
        ) : (
          <div className="space-y-3">
            {cows.map(cow => (
              <div
                key={cow.id}
                className="rounded-xl border border-slate-200 p-3"
              >
                <div className="mb-3">
                  <p className="font-bold text-slate-800">
                    {cow.name || cow.tagId}
                  </p>

                  <p className="text-xs text-slate-500">
                    {cow.tagId}
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {sessions.map(session => (
                    <label
                      key={session.key}
                      className="min-w-0 text-xs font-semibold text-slate-600"
                    >
                      {session.label}

                      <input
                        type="number"
                        min="0"
                        step="0.1"
                        inputMode="decimal"
                        placeholder="0.0"
                        value={
                          entries[cow.id]?.[session.key] ?? ''
                        }
                        onChange={event =>
                          updateEntry(
                            cow.id,
                            session.key,
                            event.target.value
                          )
                        }
                        className="mt-1 w-full min-w-0 rounded-lg border border-slate-300 px-2 py-2 text-sm font-normal text-slate-900"
                      />
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {error && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
          {error}
        </p>
      )}

      <button
        type="button"
        onClick={applyEntries}
        disabled={cows.length === 0}
        className="w-full rounded-xl bg-emerald-600 px-5 py-3 font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
      >
        Transfer Reviewed Entries to Milk Table
      </button>
    </div>
  )
}
