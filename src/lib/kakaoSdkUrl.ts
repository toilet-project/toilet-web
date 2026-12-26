/** The preload and the classic script must request exactly the same resource. */
export function kakaoSdkUrl(browserKey: string) {
  return `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(browserKey)}&autoload=false&libraries=services`
}
