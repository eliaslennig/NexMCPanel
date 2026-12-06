import { useEffect } from 'react'
import { Route, Routes, useLocation } from 'react-router-dom'
import { Nav, Footer } from './components/chrome'
import Home from './pages/Home'
import Features from './pages/Features'
import Install from './pages/Install'
import Docs from './pages/Docs'
import Nodes from './pages/Nodes'
import Users from './pages/Users'
import Backups from './pages/Backups'
import Updating from './pages/Updating'
import Troubleshooting from './pages/Troubleshooting'
import Development from './pages/Development'

function ScrollAndReveal() {
  const { pathname, hash } = useLocation()
  useEffect(() => {
    if (hash) {
      document.getElementById(hash.slice(1))?.scrollIntoView()
    } else {
      window.scrollTo(0, 0)
    }
  }, [pathname, hash])

  useEffect(() => {
    const els = document.querySelectorAll('.reveal:not(.visible)')
    if (!('IntersectionObserver' in window)) {
      els.forEach((el) => el.classList.add('visible'))
      return
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add('visible')
          io.unobserve(e.target)
        }
      })
    }, { threshold: 0.12, rootMargin: '0px 0px -30px 0px' })
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [pathname])

  return null
}

export default function App() {
  return (
    <>
      <ScrollAndReveal />
      <Nav />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/features" element={<Features />} />
        <Route path="/install" element={<Install />} />
        <Route path="/docs" element={<Docs />} />
        <Route path="/nodes" element={<Nodes />} />
        <Route path="/users" element={<Users />} />
        <Route path="/backups" element={<Backups />} />
        <Route path="/updating" element={<Updating />} />
        <Route path="/troubleshooting" element={<Troubleshooting />} />
        <Route path="/development" element={<Development />} />
        <Route path="*" element={<Home />} />
      </Routes>
      <Footer />
    </>
  )
}
