import './styles/admin-theme.css';
import '../styles/theme.css';
import '../styles/cosmetics.css';
import '../styles/set-look.css';
import { AdminApp } from './AdminApp';
import { applyMotion } from '../ui/motion';

applyMotion();
new AdminApp();
