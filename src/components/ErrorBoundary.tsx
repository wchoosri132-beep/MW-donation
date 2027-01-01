import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
  detail: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '', detail: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let message = 'เกิดข้อผิดพลาดในการแสดงผลระบบ';
    let detail = error?.message || '';
    try {
      const parsed = JSON.parse(detail);
      if (parsed && parsed.operationType) {
        message =
          parsed.error && String(parsed.error).includes('permission')
            ? 'ไม่มีสิทธิ์เข้าถึงข้อมูลส่วนนี้ หรือเซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่'
            : 'เกิดข้อผิดพลาดในการเชื่อมต่อฐานข้อมูลกลาง';
        detail = `${parsed.operationType} · ${parsed.path || '-'} · ${parsed.error || ''}`;
      }
    } catch {
      // Plain error message
    }
    return { hasError: true, message, detail };
  }

  componentDidCatch(error: Error): void {
    console.error('MW36 ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-dvh flex items-center justify-center bg-[#f6f8f5] p-6">
          <div className="max-w-lg w-full bg-white border border-[#dce5de] rounded-xl p-6 shadow-sm">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-lg bg-[#fef3f2] text-[#b42318] shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-2 flex-1">
                <h1 className="text-lg font-bold text-[#1e2d24]">
                  {this.state.message}
                </h1>
                <p className="text-sm text-[#5a6c60]">
                  ระบบ MW36 Smart Giving ตรวจพบข้อผิดพลาดที่ไม่คาดคิด กรุณารีโหลดหน้าเว็บและลองใหม่อีกครั้ง
                </p>
                {this.state.detail && (
                  <pre className="text-xs bg-[#f6f8f5] border border-[#dce5de] rounded-lg p-3 overflow-x-auto text-[#5a6c60] whitespace-pre-wrap break-all">
                    {this.state.detail}
                  </pre>
                )}
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#14533c] text-white text-sm font-semibold hover:bg-[#0e3d2b]"
                  >
                    <RotateCcw className="w-4 h-4" />
                    รีโหลดหน้าเว็บ
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
