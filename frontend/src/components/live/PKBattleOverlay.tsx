import React from 'react';
import { Swords, Trophy, X } from 'lucide-react';

export type PkLifecycleState =
  | 'IDLE'
  | 'INVITATION'
  | 'ACCEPTED'
  | 'COUNTDOWN'
  | 'ACTIVE'
  | 'FINALISING'
  | 'COMPLETED'
  | 'CANCELLED';

export interface PkBattleData {
  battleId: string;
  state: PkLifecycleState;
  hostA: { streamId: string; userId: string; username: string; score: number };
  hostB: { streamId: string; userId: string; username: string; score: number };
  remainingSeconds: number;
  winner?: 'hostA' | 'hostB' | 'draw' | null;
}

interface PKBattleOverlayProps {
  battle: PkBattleData;
  opponentVideoRef: React.RefObject<HTMLVideoElement | null>;
  isHost?: boolean;
  onCancel?: () => void;
  onDismissResult?: () => void;
}

function formatTimer(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export const PKBattleOverlay: React.FC<PKBattleOverlayProps> = ({
  battle,
  opponentVideoRef,
  isHost = false,
  onCancel,
  onDismissResult,
}) => {
  const total = battle.hostA.score + battle.hostB.score;
  const pctA = total === 0 ? 50 : Math.min(92, Math.max(8, Math.round((battle.hostA.score / total) * 100)));

  return (
    <div className="pointer-events-none">
      {/* Opponent Split-Screen Half (Right Side) */}
      {(battle.state === 'ACTIVE' || battle.state === 'COUNTDOWN' || battle.state === 'FINALISING') && (
        <div className="absolute top-16 right-2 w-[47%] h-[42%] rounded-2xl overflow-hidden border-2 border-cyan-400/80 shadow-2xl bg-zinc-950 z-15 pointer-events-auto">
          <video
            ref={opponentVideoRef}
            autoPlay
            playsInline
            className="w-full h-full object-cover"
          />
          <div className="absolute bottom-1.5 left-2 bg-black/65 px-2 py-0.5 rounded-full text-[10px] font-bold text-white truncate max-w-[85%]">
            @{battle.hostB.username}
          </div>
        </div>
      )}

      {/* Top PK Score Bar & Countdown */}
      <div className="absolute top-[60px] left-3 right-3 z-30 pointer-events-auto">
        <div className="bg-black/65 backdrop-blur-md border border-white/10 rounded-2xl p-2 space-y-1.5 shadow-xl">
          <div className="flex items-center justify-between text-[11px] font-black">
            <span className="text-[#ff70b8] truncate max-w-[35%]">
              @{battle.hostA.username} • {battle.hostA.score.toLocaleString()}
            </span>
            <span className="bg-[#ff1493] text-white px-2 py-0.5 rounded-full text-[10px] flex items-center gap-1">
              <Swords size={11} />
              <span>
                {battle.state === 'COUNTDOWN'
                  ? `Starting ${battle.remainingSeconds}s`
                  : formatTimer(battle.remainingSeconds)}
              </span>
            </span>
            <span className="text-cyan-300 truncate max-w-[35%] text-right">
              {battle.hostB.score.toLocaleString()} • @{battle.hostB.username}
            </span>
          </div>

          {/* Tug-of-War Progress Bar */}
          <div className="w-full h-2.5 rounded-full bg-cyan-500 overflow-hidden flex">
            <div
              className="h-full bg-[#ff1493] transition-all duration-300"
              style={{ width: `${pctA}%` }}
            />
          </div>

          {isHost && battle.state === 'ACTIVE' && onCancel && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onCancel}
                className="text-[10px] text-white/60 hover:text-white flex items-center gap-0.5"
              >
                <X size={10} /> End PK
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Completed Result Banner */}
      {battle.state === 'COMPLETED' && (
        <div className="absolute inset-0 z-40 bg-black/65 backdrop-blur-sm flex items-center justify-center p-6 pointer-events-auto">
          <div className="bg-[#141420] border border-[#ff1493]/50 rounded-3xl p-6 w-full max-w-xs text-center space-y-3 shadow-2xl">
            <div className="w-12 h-12 rounded-full bg-amber-400/20 text-amber-400 flex items-center justify-center mx-auto">
              <Trophy size={26} />
            </div>
            <h4 className="text-lg font-black text-white">
              {battle.winner === 'draw'
                ? 'PK Battle Draw!'
                : battle.winner === 'hostA'
                  ? `@${battle.hostA.username} Wins!`
                  : `@${battle.hostB.username} Wins!`}
            </h4>
            <p className="text-xs text-white/65">
              Final Score: {battle.hostA.score.toLocaleString()} vs {battle.hostB.score.toLocaleString()}
            </p>
            {onDismissResult && (
              <button
                type="button"
                onClick={onDismissResult}
                className="w-full py-2.5 rounded-xl bg-[#ff1493] text-white font-bold text-xs"
              >
                Return to LIVE
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
