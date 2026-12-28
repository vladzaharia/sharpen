"""The number reader's network: PARSeq tiny (Darwin Bautista, 2022, Apache License 2.0), only what our reader uses. The names of its numbers are the released file's."""
import math
import torch, torch.nn as nn, torch.nn.functional as F

D, HEADS, DEEP, SIGNS = 192, 3, 12, 97  # 95 signs that can be said, then "begin" and "nothing more".


class Attention(nn.Module):
    def __init__(s): super().__init__(); s.qkv, s.proj = nn.Linear(D, 3 * D), nn.Linear(D, D)
    def forward(s, x):
        B, N, _ = x.shape; q, k, v = s.qkv(x).reshape(B, N, 3, HEADS, D // HEADS).permute(2, 0, 3, 1, 4)
        return s.proj(F.scaled_dot_product_attention(q, k, v).transpose(1, 2).reshape(B, N, D))


class Mlp(nn.Module):
    def __init__(s): super().__init__(); s.fc1, s.fc2 = nn.Linear(D, 4 * D), nn.Linear(4 * D, D)
    def forward(s, x): return s.fc2(F.gelu(s.fc1(x)))


class Block(nn.Module):
    def __init__(s): super().__init__(); s.norm1, s.attn, s.norm2, s.mlp = nn.LayerNorm(D, eps=1e-6), Attention(), nn.LayerNorm(D, eps=1e-6), Mlp()
    def forward(s, x): x = x + s.attn(s.norm1(x)); return x + s.mlp(s.norm2(x))


class Patches(nn.Module):
    def __init__(s): super().__init__(); s.proj = nn.Conv2d(3, D, (4, 8), (4, 8))
    def forward(s, x): return s.proj(x).flatten(2).transpose(1, 2)


class Encoder(nn.Module):
    def __init__(s): super().__init__(); s.pos_embed, s.patch_embed, s.blocks, s.norm = nn.Parameter(torch.zeros(1, 128, D)), Patches(), nn.Sequential(*(Block() for _ in range(DEEP))), nn.LayerNorm(D, eps=1e-6)
    def forward(s, x): return s.norm(s.blocks(s.patch_embed(x) + s.pos_embed))


class Layer(nn.Module):
    """One question is asked of what was said so far, then of the picture."""
    def __init__(s):
        super().__init__(); many = lambda: nn.MultiheadAttention(D, 6, dropout=.1, batch_first=True)
        s.self_attn, s.cross_attn, s.linear1, s.linear2 = many(), many(), nn.Linear(D, 4 * D), nn.Linear(4 * D, D); s.norm1, s.norm2, s.norm_q, s.norm_c = (nn.LayerNorm(D) for _ in range(4)); s.off = nn.Dropout(.1)
    def forward(s, ask, said, seen, mask, pad):
        c = s.norm_c(said); x = ask + s.off(s.self_attn(s.norm_q(ask), c, c, attn_mask=mask, key_padding_mask=pad)[0]); x = x + s.off(s.cross_attn(s.norm1(x), seen, seen)[0])
        return x + s.off(s.linear2(s.off(F.gelu(s.linear1(s.norm2(x))))))


class Decoder(nn.Module):
    def __init__(s): super().__init__(); s.layers, s.norm = nn.ModuleList([Layer()]), nn.LayerNorm(D)
    def forward(s, ask, said, seen, mask, pad): return s.norm(s.layers[0](ask, said, seen, mask, pad))


class Signs(nn.Module):
    def __init__(s): super().__init__(); s.embedding = nn.Embedding(SIGNS, D)
    def forward(s, i): return math.sqrt(D) * s.embedding(i)


class Net(nn.Module):
    def __init__(s): super().__init__(); s.encoder, s.decoder, s.head, s.text_embed, s.pos_queries, s.off = Encoder(), Decoder(), nn.Linear(D, SIGNS - 2), Signs(), nn.Parameter(torch.zeros(1, 26, D)), nn.Dropout(.1)
    def decode(s, said, seen, mask, pad=None, ask=None):
        N, L = said.shape; words = s.off(torch.cat([s.text_embed(said[:, :1]), s.pos_queries[:, :L - 1] + s.text_embed(said[:, 1:])], 1))
        return s.decoder(s.off(s.pos_queries[:, :L].expand(N, -1, -1) if ask is None else ask), words, seen, mask, pad)


class Reader(nn.Module):
    """112 x 128 BGR 0 to 255. Codes for teaching: 10 to 99, 100 + a lone digit, -1 nothing."""
    def __init__(s): super().__init__(); s.net = Net()
    def pre(s, x): return F.interpolate(F.avg_pool2d(x.flip(1), (3, 1)), (32, 128), mode='bilinear', align_corners=False) / 127.5 - 1
    def loss(s, x, y):
        """The sum over all signs, and how many they were: so a batch can be taught in pieces."""
        E, B, P = 0, 95, 96; two = (y >= 10) & (y < 100); d1 = torch.where(y >= 100, y - 100, y // 10) + 1; none = y < 0
        c1 = torch.where(none, E, d1); c2 = torch.where(two, y % 10 + 1, torch.where(none, P, E)); c3 = torch.where(two, E, P)
        out = torch.stack((c1, c2, c3), 1); said = torch.stack((torch.full_like(y, B), torch.where(none, P, d1), torch.where(two, y % 10 + 1, P)), 1)
        ahead = torch.triu(torch.ones(3, 3, dtype=torch.bool, device=x.device), 1)
        return F.cross_entropy(s.net.head(s.net.decode(said, s.net.encoder(s.pre(x)), ahead, said == P)).flatten(0, 1), out.flatten(), ignore_index=P, reduction='sum'), (out != P).sum()


class Whole(nn.Module):
    """The reader as it is exported: 101 chances (0 to 99, nothing), all ten first digits carried. `shift` moves the certainty, so that the program's 0.93 stays 0.93."""
    def __init__(s, m, shift=0.): super().__init__(); s.net, s.pre, s.shift = m.net, m.pre, shift
    def forward(s, x):
        N = x.shape[0]; dv = x.device; m = s.net.encoder(s.pre(x)); pq = s.net.pos_queries; one = torch.zeros(1, 1, dtype=torch.bool, device=dv)
        p0 = s.net.head(s.net.decode(torch.full((N, 1), 95, dtype=torch.long, device=dv), m, one, None, pq[:, :1].expand(N, -1, -1)))[:, 0].softmax(1)
        said = torch.cat((torch.full((10 * N, 1), 95, dtype=torch.long, device=dv), torch.arange(1, 11, device=dv).repeat(N)[:, None]), 1); M = m[:, None].expand(N, 10, m.shape[1], m.shape[2]).reshape(10 * N, m.shape[1], m.shape[2])
        p1 = s.net.head(s.net.decode(said, M, torch.zeros(1, 2, dtype=torch.bool, device=dv), None, pq[:, 1:2].expand(10 * N, -1, -1)))[:, 0].softmax(1).reshape(N, 10, -1); a = p0[:, 1:11]
        c = torch.cat((a * p1[:, :, 0], (a[:, 1:, None] * p1[:, 1:, 1:11]).reshape(N, 90)), 1)
        if s.shift: k = math.exp(s.shift); c = c * k / (1 + c * (k - 1))
        return torch.cat((c, p0[:, :1]), 1)
