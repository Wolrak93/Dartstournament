import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { TournamentProvider } from './contexts/TournamentContext'
import AdminGuard from './admin/AdminGuard'
import BullThrowScreen from './screens/BullThrowScreen'
import ScoreEntryScreen from './screens/ScoreEntryScreen'
import RumbleScreen from './screens/RumbleScreen'
import HomeScreen from './screens/HomeScreen'
import SetupScreen from './screens/SetupScreen'
import QuickmatchSetupScreen from './quickmatch/QuickmatchSetupScreen'
import QuickmatchScreen from './quickmatch/QuickmatchScreen'
import VersusScreen from './quickmatch/VersusScreen'
import PlayersScreen from './screens/PlayersScreen'
import CamerasScreen from './camera/CamerasScreen'
import StandingsScreen from './screens/StandingsScreen'
import BracketScreen from './screens/BracketScreen'
import LightningScreen from './screens/LightningScreen'
import NextMatchesScreen from './screens/NextMatchesScreen'
import WalkOnScreen from './screens/WalkOnScreen'
import BettingScreen from './screens/BettingScreen'
import CertificatesScreen from './screens/CertificatesScreen'
import MobileLayout from './mobile/MobileLayout'
import MobileGuard from './mobile/MobileGuard'
import LoginScreen from './mobile/screens/LoginScreen'
import MobileHome from './mobile/screens/HomeScreen'
import SpielePage from './mobile/screens/SpielePage'
import VorrundeSeite from './mobile/screens/VorrundeSeite'
import BracketPage from './mobile/screens/BracketPage'
import StatisticsPage from './mobile/screens/StatisticsPage'
import ProfilPage from './mobile/screens/ProfilPage'
import WettenPage from './mobile/screens/WettenPage'
import QuickmatchPage from './mobile/quickmatch/QuickmatchPage'
import RefereePage from './mobile/referee/RefereePage'
import RumbleRefereePage from './mobile/referee/RumbleRefereePage'

const router = createBrowserRouter([
  {
    element: <AdminGuard />,
    children: [
      { path: '/', element: <HomeScreen /> },
      { path: '/setup', element: <SetupScreen /> },
      { path: '/players', element: <PlayersScreen /> },
      { path: '/cameras', element: <CamerasScreen /> },
      { path: '/quickmatch', element: <QuickmatchSetupScreen /> },
    ],
  },
  { path: '/quickmatch/versus', element: <VersusScreen /> },
  { path: '/quickmatch/play', element: <QuickmatchScreen /> },
  { path: '/bull-throw/:matchId', element: <BullThrowScreen /> },
  { path: '/score/:matchId', element: <ScoreEntryScreen /> },
  { path: '/rumble/:rumbleId', element: <RumbleScreen /> },
  { path: '/walkon/:matchId', element: <WalkOnScreen /> },
  { path: '/standings', element: <StandingsScreen /> },
  { path: '/next-matches', element: <NextMatchesScreen /> },
  { path: '/bracket', element: <BracketScreen /> },
  { path: '/lightning', element: <LightningScreen /> },
  { path: '/betting', element: <BettingScreen /> },
  { path: '/certificates', element: <CertificatesScreen /> },
  {
    path: '/mobile',
    element: <MobileLayout />,
    children: [
      { path: 'login', element: <LoginScreen /> },
      {
        element: <MobileGuard />,
        children: [
          { index: true, element: <MobileHome /> },
          { path: 'spiele', element: <SpielePage /> },
          { path: 'vorrunde', element: <VorrundeSeite /> },
          { path: 'bracket', element: <BracketPage /> },
          { path: 'statistiken', element: <StatisticsPage /> },
          { path: 'profil', element: <ProfilPage /> },
          { path: 'wetten', element: <WettenPage /> },
          { path: 'schiedsrichter/:matchId', element: <RefereePage /> },
          { path: 'rumble/:rumbleId', element: <RumbleRefereePage /> },
          { path: 'quickmatch', element: <QuickmatchPage /> },
        ],
      },
    ],
  },
])

export default function App() {
  return (
    <TournamentProvider>
      <RouterProvider router={router} />
    </TournamentProvider>
  )
}
