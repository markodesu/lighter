import { useEffect, useRef, useState } from 'react'
import { createScene } from './scene.js'
import { NAME } from './words.js'

const LABEL = {
  loading: 'Rolling it up…',
  ready: 'Hold to take a drag',
  inhaling: 'Let go to exhale',
  exhaling: 'Hold to take a drag',
  done: 'Light another',
}

const MUSIC = new URL('../The Police - Every Breath You Take (Remastered 2003).mp3', import.meta.url).href

export default function App() {
  const canvas = useRef(null)
  const scene = useRef(null)
  const audio = useRef(null)
  const [phase, setPhase] = useState('loading')
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [musicError, setMusicError] = useState('')

  useEffect(() => {
    document.title = `Happy birthday, ${NAME}`
    let dead = false
    createScene(canvas.current, {
      onPhase: (p) => !dead && setPhase(p),
      onMessage: (m) => !dead && setMessage(m),
    })
      .then((s) => {
        if (dead) s.dispose()
        else scene.current = s
      })
      .catch((e) => {
        console.error(e)
        if (!dead) setFailed(true)
      })
    return () => {
      dead = true
      scene.current?.dispose()
      scene.current = null
    }
  }, [])

  useEffect(() => {
    audio.current?.play().catch(() => {
      if (audio.current?.paused) setMusicError('Autoplay was blocked. Press the music button to start playback.')
    })
  }, [])

  const press = () => {
    if (phase === 'done') scene.current?.relight()
    else scene.current?.inhale()
  }
  const release = () => scene.current?.exhale()
  const isKey = (e) => e.key === ' ' || e.key === 'Enter'
  const toggleMusic = async () => {
    if (!audio.current) return
    if (!audio.current.paused) {
      audio.current.pause()
      return
    }
    setMusicError('')
    try {
      await audio.current.play()
    } catch (e) {
      console.error('Unable to play music', e)
      setMusicError('Music could not be played in this browser.')
    }
  }

  return (
    <main>
      <canvas ref={canvas} aria-label="A spinning 3D cigarette made of words. Drag to turn it." role="img" />
      <p className="for">for {NAME}, the one and only</p>
      <audio
        ref={audio}
        src={MUSIC}
        preload="none"
        loop
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onError={() => {
          setPlaying(false)
          setMusicError('The music file could not be loaded.')
        }}
      />
      <button
        className="music-key"
        type="button"
        onClick={toggleMusic}
        aria-label={playing ? 'Pause music' : 'Play music'}
        title={playing ? 'Pause music' : 'Play music'}
      >
        ♫
      </button>
      {failed ? (
        <h1 className="fallback">Happy birthday, {NAME}!<small>(This browser can’t draw 3D. Try another one.)</small></h1>
      ) : (
        <button
          className={`drag ${phase}`}
          disabled={phase === 'loading'}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            press()
          }}
          onPointerUp={release}
          onPointerCancel={release}
          onKeyDown={(e) => {
            if (!isKey(e)) return
            e.preventDefault()
            if (!e.repeat) press()
          }}
          onKeyUp={(e) => isKey(e) && release()}
          onBlur={release}
          onContextMenu={(e) => e.preventDefault()}
        >
          {LABEL[phase]}
        </button>
      )}
      <p className="sr" aria-live="polite">{musicError || message}</p>
    </main>
  )
}
