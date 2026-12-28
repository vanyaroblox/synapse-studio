(() => {
  const canvas = document.querySelector('#signal');
  if (!window.THREE || !canvas.getContext('webgl')) return;
        const raymarchVertexShader = `
            varying vec2 vUv;
            void main() {
                vUv = uv;
                gl_Position = vec4(position, 1.0);
            }
        `;

        const raymarchFragmentShader = `
            precision highp float;

            uniform vec2 uResolution;
            uniform float uTime;
            uniform vec2 uPointer;
            uniform float uScroll;
            uniform float uIsMobile;

            varying vec2 vUv;

            // Плавный минимум (Smooth Minimum) для жидкого слияния метаболлов без швов
            float smin(float a, float b, float k) {
                float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
                return mix(b, a, h) - k * h * (1.0 - h);
            }

            // 3D-вращение
            mat2 rot2D(float a) {
                float s = sin(a), c = cos(a);
                return mat2(c, -s, s, c);
            }

            // Гладкая органическая волновая деформация (C-infinity непрерывная, без фасеток)
            float fluidWarp(vec3 p, float t) {
                vec3 q = p;
                q.xy *= rot2D(t * 0.22);
                q.yz *= rot2D(-t * 0.17);
                float w1 = sin(q.x * 1.65 + t * 0.85) * cos(q.y * 1.55 - t * 0.72) * sin(q.z * 1.6 + t * 0.65);
                float w2 = sin(q.x * 2.9 - t * 1.1 + q.z * 2.1) * 0.35;
                return (w1 + w2) * 0.36;
            }

            // SDF всей жидкой скульптуры: верхняя группа (позади заголовка) + нижняя сфера (позади CTA) + сателлит
            float mapScene(vec3 p) {
                float t = uTime * 0.85;
                float scrollShift = uScroll * 1.35;

                // Смещение от курсора / тача
                vec2 ptr = uPointer * (uIsMobile > 0.5 ? 0.28 : 0.48);

                // --- 1. ВЕРХНИЙ ОРГАНИЧЕСКИЙ ОБЪЕМ (позади крупной типографики) ---
                vec3 pTop = p - vec3(-0.18 + ptr.x * 0.18, 1.27 + 0.12*sin(t*0.92) + scrollShift * 0.65 + ptr.y * 0.35, -0.2);
                pTop.xz *= rot2D(t * 0.25 + ptr.x * 0.5);
                pTop.xy *= rot2D(sin(t * 0.3) * 0.18);

                float dTopMain = length(pTop * vec3(0.84, 1.04, 0.92)) - 1.28 + fluidWarp(pTop, t);
                vec3 pTopLobe = pTop - vec3(-0.78, -0.35, 0.35);
                float dTopLobe = length(pTopLobe) - 0.72 + fluidWarp(pTopLobe * 1.2, t + 1.4) * 0.7;
                float topGroup = smin(dTopMain, dTopLobe, 0.62);

                // --- 2. НИЖНЯЯ ЖИДКАЯ КАПЛЯ (позади капсулы CTA, как на 1-м референсе) ---
                vec3 pBot = p - vec3(0.06 - ptr.x * 0.23, -1.34 - 0.1*sin(t*0.92) + scrollShift * 0.45 - ptr.y * 0.3, 0.12);
                pBot.yz *= rot2D(-t * 0.22 + ptr.y * 0.4);
                pBot.xz *= rot2D(-t * 0.18);

                float dBotMain = length(pBot * vec3(0.92, 0.96, 0.95)) - 1.16 + fluidWarp(pBot * 1.08, t + 2.7);
                vec3 pBotLobe = pBot - vec3(0.65, 0.42, 0.28);
                float dBotLobe = length(pBotLobe) - 0.62 + fluidWarp(pBotLobe, t + 4.1) * 0.6;
                float botGroup = smin(dBotMain, dBotLobe, 0.55);

                // --- 3. ПРАВЫЙ ПАРЯЩИЙ САТЕЛЛИТ ---
                float sideX = uIsMobile > 0.5 ? 1.67 : 2.85;
                vec3 pSide = p - vec3(sideX + sin(t * 0.5) * 0.15, 0.08 + cos(t * 0.6) * 0.22 + scrollShift * 0.5, -0.65);
                float dSide = length(pSide) - 0.71 + fluidWarp(pSide * 1.5, t + 5.2) * 0.5;

                // Мягкое гравитационное притяжение между верхней и нижней каплями
                float d = smin(topGroup, botGroup, 0.38);
                d = min(d, dSide);
                return d;
            }

            // Аналитически гладкая нормаль через центральные разности (тетраэдральный метод)
            vec3 calcNormal(vec3 p) {
                const float h = 0.0012;
                const vec2 k = vec2(1.0, -1.0);
                return normalize(
                    k.xyy * mapScene(p + k.xyy * h) +
                    k.yyx * mapScene(p + k.yyx * h) +
                    k.yxy * mapScene(p + k.yxy * h) +
                    k.xxx * mapScene(p + k.xxx * h)
                );
            }

            // Подповерхностное рассеивание света (толщина/мягкость края)
            float calcSubsurface(vec3 p, vec3 rd, float distStep) {
                float occ = 0.0;
                for (int i = 1; i <= 4; i++) {
                    float h = distStep * float(i);
                    float d = mapScene(p + rd * h);
                    occ += clamp(-d / h, 0.0, 1.0);
                }
                return clamp(occ * 0.28, 0.0, 1.0);
            }

            void main() {
                // Нормализованные координаты экрана с учетом соотношения сторон
                vec2 uv = gl_FragCoord.xy / uResolution.xy - 0.5;
                uv.x *= clamp(uResolution.x/uResolution.y,0.49,1.53);
                uv.y += 0.068;
                uv *= mix(1.34,1.68,uIsMobile);
                uv *= rot2D(0.27 + 0.085*sin(uTime*0.36) + uScroll*0.12);
                // Камера
                vec3 ro = vec3(0.0, 0.0, 5.2);
                vec3 rd = normalize(vec3(uv, -1.45));

                // Raymarching (64 шага с высокой точностью)
                float t = 0.0;
                float d = 0.0;
                bool hit = false;
                float minDist = 100.0;

                for (int i = 0; i < 64; i++) {
                    vec3 p = ro + rd * t;
                    d = mapScene(p);
                    minDist = min(minDist, d);
                    if (d < 0.0015) {
                        hit = true;
                        break;
                    }
                    if (t > 10.0) break;
                    t += d * 0.77;
                }

                // Глубокий бархатный черный фон (#030303) + мягкий атмосферный ореол вокруг жидких капель
                vec3 bg = vec3(0.0, 0.0, 0.0);
                float halo = exp(-minDist * 4.2) * 0.052;
                float haloMix = smoothstep(-1.5, 1.5, uv.y + sin(uTime * 0.35) * 0.25);
                vec3 amberGlow = vec3(1.0, 0.42, 0.17);     // #FF6B2B
                vec3 peachGlow = vec3(1.0, 0.64, 0.30);     // #FFA34D
                vec3 coralGlow = vec3(0.95, 0.24, 0.28);    // Crimson-coral
                vec3 indigoGlow = vec3(0.35, 0.29, 1.0);    // #5B4BFF
                vec3 cyanGlow = vec3(0.22, 0.74, 0.97);     // #38BDF8

                vec3 col = bg + mix(indigoGlow, amberGlow, haloMix) * halo;

                if (hit) {
                    vec3 p = ro + rd * t;
                    vec3 n = calcNormal(p);
                    vec3 v = -rd;

                    float ndotv = clamp(dot(n, v), 0.0, 1.0);
                    float fresnel = pow(1.0 - ndotv, 2.85);
                    float sharpRim = pow(1.0 - ndotv, 4.8);
                    float midGlow = pow(1.0 - ndotv, 1.6);

                    // Сдвиг палитры при скролле и движении волны
                    float colorWave = sin(p.y * 1.4 + p.x * 1.1 + uTime * 0.45 + uScroll * 1.5) * 0.5 + 0.5;
                    float topWarmth = smoothstep(-1.4, 1.4, p.y + n.x * 0.65);
                    float coolSide = smoothstep(-0.3, 1.2, -n.y * 0.75 - n.x * 0.55 + sin(uScroll) * 0.3);

                    // Многослойное перетекание цвета по краям жидкого обсидианового стекла
                    vec3 warmSpectrum = mix(coralGlow, mix(amberGlow, peachGlow, colorWave), topWarmth);
                    vec3 coolSpectrum = mix(indigoGlow, cyanGlow, clamp(n.x * 0.5 + 0.5, 0.0, 1.0));
                    vec3 rimSpectrum = mix(warmSpectrum, coolSpectrum, smoothstep(0.12,0.82,coolSide));

                    // Подповерхностное внутреннее свечение (Subsurface Scattering)
                    float sss = calcSubsurface(p, rd, 0.14);
                    vec3 internalGlow = mix(amberGlow, indigoGlow, coolSide) * (1.0 - sss) * midGlow * 0.42;

                    // Зеркальные блики студийного света (гладкие, стеклянные)
                    vec3 lightDir1 = normalize(vec3(0.8, 0.9, 0.7));
                    vec3 lightDir2 = normalize(vec3(-0.85, -0.6, 0.65));
                    vec3 h1 = normalize(lightDir1 + v);
                    vec3 h2 = normalize(lightDir2 + v);

                    float spec1 = pow(max(dot(n, h1), 0.0), 48.0);
                    float spec2 = pow(max(dot(n, h2), 0.0), 32.0);

                    // Хроматическая дисперсия на самом контуре (легкое разделение теплого и холодного края)
                    vec3 dispersion = vec3(
                        fresnel * 1.15 * rimSpectrum.r,
                        pow(1.0 - ndotv, 3.0) * 1.05 * rimSpectrum.g,
                        pow(1.0 - ndotv, 2.55) * 1.2 * rimSpectrum.b
                    );

                    // Темное бархатное обсидиановое ядро + яркие светящиеся стеклянные грани
                    vec3 obsidianCore = vec3(0.003, 0.003, 0.006);
                    float ribbon = exp(-24.0*abs(n.y + 0.32*n.x + 0.18*sin(p.x*3.0+uTime*0.5)));
                    vec3 band = mix(vec3(0.25,0.24,1.0), vec3(1.0,0.27,0.045),smoothstep(-0.65,0.4,n.y+p.y*.23));
                    col = obsidianCore + ribbon*band*(0.035+0.72*midGlow)
                        + internalGlow
                        + dispersion * 1.55
                        + rimSpectrum * sharpRim * 0.85
                        + peachGlow * spec1 * 0.16
                        + cyanGlow * spec2 * 0.12;

                    // Мягкое антиалиасинг-сглаживание внешнего контура
                    float edgeSmooth = smoothstep(0.0, 0.14, ndotv);
                    col = mix(bg + mix(indigoGlow, amberGlow, haloMix) * halo, col, edgeSmooth);
                }

                // Мягкий кинематографический tone-mapping
                col = col / (1.0 + col * 0.22);
                col = pow(max(col, 0.0), vec3(0.94));

                gl_FragColor = vec4(col, 1.0);
            }
        `;

  const T=THREE;
  const renderer=new T.WebGLRenderer({canvas, powerPreference:'low-power'});
  const scene=new T.Scene(), camera=new T.OrthographicCamera(-1,1,1,-1,0,1);
  const uniforms={
    uResolution:{value:new T.Vector2()}, uTime:{value:1.6},
    uPointer:{value:new T.Vector2()}, uScroll:{value:0}, uIsMobile:{value:0}
  };
  scene.add(new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({
    uniforms, vertexShader:raymarchVertexShader, fragmentShader:raymarchFragmentShader
  })));
  const target=new T.Vector2(), motion=matchMedia('(prefers-reduced-motion: reduce)');
  let visible=true, frame=0, last=0;
  function wake(){
    if(visible && !document.hidden && !frame) frame=requestAnimationFrame(draw);
  }
  function draw(now){
    frame=0;
    if(!visible || document.hidden) return;
    if(!motion.matches){
      if(now-last<32){wake();return}
      const dt=Math.min(64,now-last)/1000;
      uniforms.uTime.value+=dt*.78;
      uniforms.uPointer.value.lerp(target,1-Math.exp(-4*dt));
      uniforms.uScroll.value+=(Math.min(scrollY/innerHeight,1)-uniforms.uScroll.value)*(1-Math.exp(-5*dt));
      wake();
    }
    last=now;
    renderer.render(scene,camera);
    canvas.classList.add('ready');
  }
  function resize(){
    const w=canvas.clientWidth,h=canvas.clientHeight;
    const scale=Math.min(devicePixelRatio,1.5,Math.sqrt(1050000/(w*h)));
    renderer.setSize(w*scale,h*scale,false);
    uniforms.uResolution.value.set(canvas.width,canvas.height);
    uniforms.uIsMobile.value=innerWidth<=760?1:0;
    wake();
  }
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;wake()}).observe(canvas);
  document.addEventListener('visibilitychange',wake);
  motion.addEventListener('change',wake);
  addEventListener('pointermove',e=>{
    if(!motion.matches && visible) target.set(2*e.clientX/innerWidth-1,1-2*e.clientY/innerHeight);
  },{passive:true});
  document.addEventListener('pointerleave',()=>target.set(0,0));
  resize();
})();


